/**
 * Auth: salted SHA-256 passwords, server-side sessions (CacheService + Sessions sheet),
 * login throttling, OTP password reset, logins and their roles.
 */

function hashPwd_(pwd, salt) {
    let h = salt + "|" + pwd;
    for (let i = 0; i < 200; i++) {
        const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h, Utilities.Charset.UTF_8);
        h = Utilities.base64Encode(bytes);
    }
    return h;
}

function newSalt_() {
    return uuid_().slice(0, 16);
}

function publicUser_(u) {
    return { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, active: u.active, employee_id: u.employee_id || 0 };
}

/**
 * A salesperson's employee, or why their login no longer works: the employee was deleted, or has left
 * and their last day has passed. Every request checks it, so leaving ends the login by itself.
 */
function salesEmployee_(u) {
    const e = u.employee_id ? findBy_("Employees", "id", Number(u.employee_id)) : null;
    if (!e) return { error: "This login isn't linked to an employee. Ask an admin." };
    if (e.status === "left" && (!e.dol || String(e.dol) < todayStr_())) return { error: "Your login has ended. Ask an admin." };
    return { employee: e };
}

function validatePassword_(pwd) {
    if (!pwd || String(pwd).length < 6) fail_("Password must be at least 6 characters");
}

const EMAIL_RE_ = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/* ---------- sessions ---------- */

function createSession_(user, device) {
    const token = uuid_() + uuid_();
    const now = new Date();
    const exp = new Date(now.getTime() + APP.SESSION_DAYS * 86400000);
    appendRows_("Sessions", [
        { token, user_id: user.id, created_at: fmtDateTime_(now), expires_at: fmtDateTime_(exp), device: str_(device).slice(0, 120) },
    ]);
    CacheService.getScriptCache().put("s_" + token, String(user.id), 21600);
    return token;
}

// returns ctx {user, token} or throws AUTH_EXPIRED
function authenticate_(token) {
    if (!token || typeof token !== "string" || token.length < 40) fail_("Please log in", "AUTH_EXPIRED");
    const cache = CacheService.getScriptCache();
    let uid = cache.get("s_" + token);
    if (!uid) {
        const s = findBy_("Sessions", "token", token);
        if (!s || s.expires_at < nowStr_()) fail_("Session expired, please log in again", "AUTH_EXPIRED");
        uid = String(s.user_id);
        cache.put("s_" + token, uid, 21600);
    }
    const user = findBy_("Users", "id", Number(uid));
    if (!user || !user.active) {
        cache.remove("s_" + token);
        fail_("Account inactive. Contact an admin.", "AUTH_EXPIRED");
    }
    if (user.role === "salesperson") {
        const s = salesEmployee_(user);
        if (s.error) {
            cache.remove("s_" + token);
            fail_(s.error, "AUTH_EXPIRED");
        }
        return { user, token, employee: s.employee };
    }
    return { user, token };
}

function endSession_(token) {
    CacheService.getScriptCache().remove("s_" + token);
    const s = findBy_("Sessions", "token", token);
    if (s) deleteRow_("Sessions", s);
}

// drop all sessions of a user (deactivate / password change)
function endUserSessions_(userId, exceptToken) {
    const cache = CacheService.getScriptCache();
    const rows = rows_("Sessions").filter((s) => s.user_id === userId && s.token !== exceptToken);
    rows.forEach((s) => cache.remove("s_" + s.token));
    emptyRows_("Sessions", rows.map((s) => s._r)); // emptied, not deleted — see deleteRow_
}

/* ---------- public actions ---------- */

function apiLogin_(p) {
    const email = str_(p.email).toLowerCase();
    const pwd = String(p.password || "");
    if (!email || !pwd) fail_("Email and password required");

    const cache = CacheService.getScriptCache();
    const fk = "lf_" + email;
    const fails = num_(cache.get(fk), 0);
    if (fails >= 5) fail_("Too many attempts. Try again in 10 minutes.");

    const u = findBy_("Users", "email", email);
    if (!u || hashPwd_(pwd, u.salt) !== u.pwd_hash) {
        cache.put(fk, String(fails + 1), 600);
        fail_("Invalid email or password");
    }
    if (!u.active) fail_("Account inactive. Contact an admin.");
    const sales = u.role === "salesperson" ? salesEmployee_(u) : null;
    if (sales && sales.error) fail_(sales.error);
    cache.remove(fk);

    const token = withLock_(() => {
        const now = nowStr_();
        emptyRows_("Sessions", rows_("Sessions").filter((x) => x.user_id === u.id && x.expires_at < now).map((x) => x._r));
        const t = createSession_(u, p.device);
        log_({ user: u }, "LOGIN", "Users", u.id, "");
        return t;
    });
    const data = { token, user: publicUser_(u) };
    // the first screen's figures, if the app asked for them: otherwise it has to come straight back for
    // them, and every trip to Google is seconds. After the lock, so nobody's save waits for it.
    if (Array.isArray(p.reads) && p.reads.length && p.reads.length <= MAX_READS_) data.loaded = runReads_(p.reads, { user: u, token, employee: sales && sales.employee });
    return { data };
}

function apiLogout_(p, ctx) {
    withLock_(() => endSession_(ctx.token));
    return { message: "Logged out" };
}

function apiForgotPassword_(p) {
    const email = str_(p.email).toLowerCase();
    // same answer whether or not the account exists, so nobody can use this to find out which
    // addresses are real logins and then go after them
    const okMsg = "If this email is registered, a reset code has been sent.";

    // Both limits are applied to every address, before we know whether it exists. Checking after
    // would leave unknown addresses unthrottled, and would make the very appearance of these errors
    // proof that an address is real.
    const cache = CacheService.getScriptCache();
    if (cache.get("otp_sent_" + email)) fail_("Please wait a minute before requesting another code.");
    // a burst of requests would drain the account's daily send quota and take the slip emails down
    // with it. Cache entries cap out at 6 hours, hence the window.
    const dayKey = "otp_day_" + email;
    const sentToday = num_(cache.get(dayKey), 0);
    if (sentToday >= 10) fail_("Too many reset requests. Please try later or ask an admin.");
    cache.put("otp_sent_" + email, "1", 60);
    cache.put(dayKey, String(sentToday + 1), 21600);

    const u = findBy_("Users", "email", email);
    // a salesperson's password is set by an admin (the owner's rule): no code, and the same answer, so
    // this doesn't tell anyone which addresses are salespeople
    if (!u || !u.active || u.role === "salesperson") return { message: okMsg };

    const otp = String(Math.floor(100000 + Math.random() * 900000));
    withLock_(() => {
        const row = findBy_("Users", "email", email);
        row.otp = hashPwd_(otp, row.salt);
        row.otp_exp = fmtDateTime_(new Date(Date.now() + 10 * 60000));
        updateRows_("Users", [row]);
    });

    const biz = setting_("business_name");
    MailApp.sendEmail({
        to: email,
        subject: biz + " Employees — Password reset code",
        body: "Hi " + u.name + ",\n\nYour password reset code is: " + otp + "\nIt expires in 10 minutes.\n\n— " + biz,
        htmlBody:
            '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;background:#FAF7F2">' +
            '<div style="background:#fff;border-radius:12px;padding:28px;border-top:5px solid #F5BF03">' +
            '<h2 style="margin:0 0 8px;color:#654321;font-family:Georgia,serif">' + escHtml_(biz) + "</h2>" +
            '<p style="color:#403B37">Hi ' + escHtml_(u.name) + ", use this code to reset your password:</p>" +
            '<div style="font-size:32px;font-weight:700;letter-spacing:8px;text-align:center;background:#FFF4CC;border-radius:8px;padding:16px;color:#1A1A1A">' +
            otp + "</div>" +
            '<p style="color:#888;font-size:13px">It expires in 10 minutes. Ignore this email if you did not request it.</p>' +
            "</div></div>",
    });
    return { message: okMsg };
}

function apiResetPassword_(p) {
    const email = str_(p.email).toLowerCase();
    const otp = str_(p.otp);
    validatePassword_(p.password);
    const cache = CacheService.getScriptCache();
    const fk = "otpf_" + email;
    if (num_(cache.get(fk), 0) >= 5) fail_("Too many attempts. Request a new code.");

    return withLock_(() => {
        const u = findBy_("Users", "email", email);
        if (!u || u.role === "salesperson" || !u.otp || u.otp_exp < nowStr_() || hashPwd_(otp, u.salt) !== u.otp) {
            cache.put(fk, String(num_(cache.get(fk), 0) + 1), 600);
            fail_("Invalid or expired code");
        }
        u.salt = newSalt_();
        u.pwd_hash = hashPwd_(String(p.password), u.salt);
        u.otp = "";
        u.otp_exp = "";
        u.updated_at = nowStr_();
        updateRows_("Users", [u]);
        endUserSessions_(u.id);
        log_({ user: u }, "RESET_PWD", "Users", u.id, "Password reset via email code");
        return { message: "Password changed. Please log in." };
    });
}

/* ---------- own account ---------- */

function apiMe_(p, ctx) {
    return { data: publicUser_(ctx.user) };
}

function apiChangePassword_(p, ctx) {
    validatePassword_(p.new_password);
    return withLock_(() => {
        const u = findBy_("Users", "id", ctx.user.id);
        if (hashPwd_(String(p.current_password || ""), u.salt) !== u.pwd_hash) fail_("Current password is incorrect");
        u.salt = newSalt_();
        u.pwd_hash = hashPwd_(String(p.new_password), u.salt);
        u.updated_at = nowStr_();
        updateRows_("Users", [u]);
        endUserSessions_(u.id, ctx.token);
        log_(ctx, "CHANGE_PWD", "Users", u.id, "");
        return { message: "Password changed" };
    });
}

/* ---------- logins ---------- */

function roleLabel_(role) {
    return role === "owner" ? "Admin" : role === "manager" ? "Manager" : role === "salesperson" ? "Salesperson" : String(role || "no role");
}

function apiListUsers_(p, ctx) {
    const emps = {};
    rows_("Employees").forEach((e) => (emps[e.id] = e));
    return {
        data: rows_("Users").map((u) => {
            const out = Object.assign(publicUser_(u), { created_at: u.created_at });
            // a salesperson's employee: their name, and whether the login still works
            if (u.role === "salesperson") {
                const e = emps[u.employee_id];
                out.employee = e ? { id: e.id, name: e.name, emp_no: e.emp_no, left: !salesEmployee_(u).employee } : null;
            }
            return out;
        }),
    };
}

// the employee a salesperson's login is for: one that exists, still works here, and has no login yet
function loginEmployee_(p, u) {
    const id = Number(p.employee_id) || (u && u.employee_id) || 0;
    if (!id) fail_("Choose the employee this login is for");
    const e = findBy_("Employees", "id", id);
    if (!e) fail_("Employee not found");
    // a login already theirs can still be renamed or given a new password after they leave
    const same = u && Number(u.employee_id) === id;
    if (!same && e.status === "left" && (!e.dol || String(e.dol) < todayStr_())) fail_(e.name + " has left");
    const other = rows_("Users").find((x) => x.role === "salesperson" && Number(x.employee_id) === id && (!u || x.id !== u.id));
    if (other) fail_(e.name + " already has a login (" + other.email + ")");
    return e;
}

function apiSaveUser_(p, ctx) {
    const name = str_(p.name);
    const email = str_(p.email).toLowerCase();
    // never guessed: a login made an admin by accident would see every salary
    const role = str_(p.role);
    if (role && ROLES.indexOf(role) < 0) fail_("Choose Admin, Manager or Salesperson");
    if (!p.id && !role) fail_("Choose Admin, Manager or Salesperson for this login");
    if (!name) fail_("Name is required");
    if (!EMAIL_RE_.test(email)) fail_("Valid email is required");

    return withLock_(() => {
        const dup = findBy_("Users", "email", email);
        const now = nowStr_();
        if (p.id) {
            const u = findBy_("Users", "id", Number(p.id));
            if (!u) fail_("Login not found");
            if (dup && dup.id !== u.id) fail_("Email already in use");
            const was = u.role;
            const wasEmp = u.employee_id || 0;
            if (role && role !== was && u.id === ctx.user.id) fail_("You cannot change your own role");
            const sales = (role || was) === "salesperson" ? loginEmployee_(p, was === "salesperson" ? u : null) : null;
            u.name = name;
            u.email = email;
            u.phone = str_(p.phone);
            if (role) u.role = role; // not sent (an app from before there were roles): they keep theirs
            u.employee_id = sales ? sales.id : 0; // only a salesperson's login is someone's
            // another employee is another person's roster: nothing of the first may stay open
            if (u.employee_id !== wasEmp) endUserSessions_(u.id);
            if (p.password) {
                validatePassword_(p.password);
                u.salt = newSalt_();
                u.pwd_hash = hashPwd_(String(p.password), u.salt);
            }
            // a new role starts with a new login, so no screen or figure from the old one stays open
            if (p.password || u.role !== was) endUserSessions_(u.id, u.id === ctx.user.id ? ctx.token : undefined);
            u.updated_at = now;
            updateRows_("Users", [u]);
            log_(ctx, "UPDATE", "Users", u.id, name + (u.role !== was ? " — " + roleLabel_(was) + " → " + roleLabel_(u.role) : ""));
            return { message: "Login updated", data: publicUser_(u) };
        }
        if (dup) fail_("Email already in use");
        const sales = role === "salesperson" ? loginEmployee_(p, null) : null;
        validatePassword_(p.password);
        const salt = newSalt_();
        const u = {
            id: nextId_("Users"), name, email, phone: str_(p.phone), role,
            pwd_hash: hashPwd_(String(p.password), salt), salt, active: 1, otp: "", otp_exp: "",
            created_at: now, updated_at: now, employee_id: sales ? sales.id : 0,
        };
        appendRows_("Users", [u]);
        log_(ctx, "CREATE", "Users", u.id, name + " — " + roleLabel_(role) + (sales ? " (" + sales.name + ")" : ""));
        return { message: "Login added", data: publicUser_(u) };
    });
}

function apiToggleUser_(p, ctx) {
    return withLock_(() => {
        const u = findBy_("Users", "id", Number(p.id));
        if (!u) fail_("Login not found");
        if (u.id === ctx.user.id) fail_("You cannot deactivate yourself");
        u.active = u.active ? 0 : 1;
        u.updated_at = nowStr_();
        updateRows_("Users", [u]);
        if (!u.active) endUserSessions_(u.id);
        log_(ctx, u.active ? "ACTIVATE" : "DEACTIVATE", "Users", u.id, u.name);
        return { message: u.active ? "Login activated" : "Login deactivated", data: publicUser_(u) };
    });
}

function apiDeleteUser_(p, ctx) {
    return withLock_(() => {
        const u = findBy_("Users", "id", Number(p.id));
        if (!u) fail_("Login not found");
        if (u.id === ctx.user.id) fail_("You cannot delete yourself");
        endUserSessions_(u.id);
        deleteRow_("Users", findBy_("Users", "id", u.id));
        log_(ctx, "DELETE", "Users", u.id, u.name);
        return { message: "Login deleted" };
    });
}

function escHtml_(s) {
    return String(s === null || s === undefined ? "" : s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
