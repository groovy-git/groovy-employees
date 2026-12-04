/**
 * Web API. The app POSTs {action, token, payload} as text/plain JSON
 * (text/plain avoids a CORS preflight, which Apps Script cannot answer).
 * Every action is listed here with the roles allowed to call it — the role always
 * comes from the server-side session, never from the request.
 */

const A_ = ["owner"]; // admins only: everything that shows or changes pay, people, settings or logins
const R_ = ["owner", "manager"]; // the roster as a whole. Nothing on this list returns pay.
const ANY_ = ["owner", "manager", "salesperson"]; // what any login needs: who they are, logging out, their password
// a salesperson: only their own things, and the employee is always the one their login belongs to.
// Never put them on R_: getRoster has everyone's dates and paid offs.
const S_ = ["salesperson"];

// built lazily: Apps Script evaluates files in load order, so top-level code
// must not reference functions from other files
let ACTIONS_CACHE_ = null;
function actions_() {
    if (ACTIONS_CACHE_) return ACTIONS_CACHE_;
    ACTIONS_CACHE_ = {
    // public
    ping: { fn: () => ({ data: { time: nowStr_() } }), public: true },
    login: { fn: apiLogin_, public: true },
    forgotPassword: { fn: apiForgotPassword_, public: true },
    resetPassword: { fn: apiResetPassword_, public: true },

    // session
    bootstrap: { fn: apiBootstrap_, roles: ANY_ },
    me: { fn: apiMe_, roles: ANY_ },
    logout: { fn: apiLogout_, roles: ANY_ },
    changePassword: { fn: apiChangePassword_, roles: ANY_ },
    dashboard: { fn: apiDashboard_, roles: A_ },
    load: { fn: apiLoad_, roles: ANY_ }, // several reads at once; each is checked against its own roles

    // a salesperson's own
    myRoster: { fn: apiMyRoster_, roles: S_ },
    mySlips: { fn: apiMySlips_, roles: S_ },
    mySlip: { fn: apiMySlip_, roles: S_ },
    mySlipPdf: { fn: apiMySlipPdf_, roles: S_ },
    myDetails: { fn: apiMyDetails_, roles: S_ },

    // employees
    listEmployees: { fn: apiListEmployees_, roles: A_ },
    saveEmployee: { fn: apiSaveEmployee_, roles: A_ },
    setEmployeeStatus: { fn: apiSetEmployeeStatus_, roles: A_ },
    deleteEmployee: { fn: apiDeleteEmployee_, roles: A_ },

    // roster
    getRoster: { fn: apiGetRoster_, roles: R_ },
    saveRoster: { fn: apiSaveRoster_, roles: R_ },
    setRosterOffs: { fn: apiSetRosterOffs_, roles: A_ }, // how many offs are paid is pay
    saveEvent: { fn: apiSaveEvent_, roles: R_ }, // an event has no pay in it
    deleteEvent: { fn: apiDeleteEvent_, roles: R_ },
    listKiosks: { fn: apiListKiosks_, roles: A_ },
    saveKiosk: { fn: apiSaveKiosk_, roles: A_ },
    toggleKiosk: { fn: apiToggleKiosk_, roles: A_ },

    // salary slips
    listMonth: { fn: apiListMonth_, roles: A_ },
    getSlip: { fn: apiGetSlip_, roles: A_ },
    employeeSlips: { fn: apiEmployeeSlips_, roles: A_ },
    saveSlip: { fn: apiSaveSlip_, roles: A_ },
    prepareMonth: { fn: apiPrepareMonth_, roles: A_ },
    finalizeSlip: { fn: apiFinalizeSlip_, roles: A_ },
    reopenSlip: { fn: apiReopenSlip_, roles: A_ },
    deleteSlip: { fn: apiDeleteSlip_, roles: A_ },
    emailSlip: { fn: apiEmailSlip_, roles: A_ },
    emailMonth: { fn: apiEmailMonth_, roles: A_ },
    saveSlipPdf: { fn: apiSaveSlipPdf_, roles: A_ },
    fillSlipFromRoster: { fn: apiFillSlipFromRoster_, roles: A_ },

    // logins, settings, log
    listUsers: { fn: apiListUsers_, roles: A_ },
    saveUser: { fn: apiSaveUser_, roles: A_ },
    toggleUser: { fn: apiToggleUser_, roles: A_ },
    deleteUser: { fn: apiDeleteUser_, roles: A_ },
    getSettings: { fn: apiGetSettings_, roles: A_ },
    saveSettings: { fn: apiSaveSettings_, roles: A_ },
    listLogs: { fn: apiListLogs_, roles: A_ },
    };
    return ACTIONS_CACHE_;
}

function doPost(e) {
    let req = null;
    try {
        req = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    } catch (err) {
        return json_({ success: false, code: "BAD_REQUEST", message: "Invalid request" });
    }
    return json_(dispatchOnce_(req));
}

// reads are safe to run again, so their saved reply is kept only briefly — long enough to cover a
// retry after Google loses one, not long enough to hand anyone stale figures
const READ_ACTIONS_ = {
    bootstrap: 1, me: 1, ping: 1, dashboard: 1, listEmployees: 1, listMonth: 1, getSlip: 1, employeeSlips: 1,
    listUsers: 1, getSettings: 1, listLogs: 1, getRoster: 1, listKiosks: 1, load: 1,
    myRoster: 1, mySlips: 1, mySlip: 1, mySlipPdf: 1, myDetails: 1,
};

/**
 * Google sometimes loses the reply (404 on the …/macros/echo redirect) after the script has already run.
 * The app then retries with the same req_id: a write that already happened returns its saved reply
 * instead of running twice (no second slip, no second email). Requests without req_id run as before.
 */
function dispatchOnce_(req) {
    const id = req && typeof req.req_id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(req.req_id) ? req.req_id : "";
    if (!id) return dispatch_(req);
    // A saved reply is handed back before anyone is asked who they are, so it must be worth nothing to
    // anyone else. It is filed under the request AND under something only its sender has: the session,
    // for whoever is logged in; and for the actions that need no login — a login's reply IS a session —
    // a fingerprint of what was sent, the password included. The phone that retries sends the very same
    // thing and is answered as before; a request id on its own opens nothing. (The same as Groovy Kiosk.)
    const acts = actions_();
    const def = Object.prototype.hasOwnProperty.call(acts, req.action) ? acts[req.action] : null;
    if (!def) return dispatch_(req);
    const isRead = !!READ_ACTIONS_[req.action];
    const cache = CacheService.getScriptCache();
    const key = "rq_" + id + "_" + (def.public ? sentMark_(req.payload) : typeof req.token === "string" ? req.token.slice(0, 24) : "");
    const seen = cache.get(key);
    if (seen === "PENDING")
        return {
            success: false,
            code: "IN_PROGRESS",
            message: isRead ? "Still fetching that — one moment…" : "Still saving your last request — one moment…",
        };
    if (seen) {
        try {
            return JSON.parse(seen);
        } catch (e) {
            /* unreadable → run again */
        }
    }
    cache.put(key, "PENDING", 120); // a retry arriving while this runs waits instead of running again
    const res = dispatch_(req);
    try {
        // a login's own answer is kept for a retry, but not the figures that came along with it
        const keep = res.data && res.data.loaded ? Object.assign({}, res, { data: Object.assign({}, res.data, { loaded: undefined }) }) : res;
        const out = JSON.stringify(keep);
        // failures aren't kept, so a retry can try again; big replies can't be cached (100 KB limit).
        // A save is remembered for 6 hours (the cache's limit): a phone locked mid-save can retry much later.
        if (res.success && out.length < 90000) cache.put(key, out, isRead ? 120 : 21600);
        else cache.remove(key);
    } catch (e) {
        cache.remove(key);
    }
    return res;
}

// a fingerprint of a request's contents: the same contents give the same mark, and nothing can be read back out of it
function sentMark_(payload) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(payload === undefined ? {} : payload), Utilities.Charset.UTF_8);
    return Utilities.base64Encode(bytes).slice(0, 24);
}

function doGet() {
    return json_({ success: true, app: APP.NAME, time: nowStr_() });
}

function json_(obj) {
    return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function dispatch_(req) {
    resetReqCache_();
    REQ_CACHE_.__api = true; // sheet handles and header rows can be reused for this request (db.gs sheet_)
    const action = req && req.action;
    const acts = actions_();
    const def = Object.prototype.hasOwnProperty.call(acts, action) ? acts[action] : null;
    if (!def) return { success: false, code: "BAD_ACTION", message: "Unknown action" };
    try {
        let ctx = null;
        if (!def.public) {
            ctx = authenticate_(req.token);
            if (def.roles.indexOf(ctx.user.role) < 0) fail_("You don't have permission to do this", "FORBIDDEN");
        }
        const res = def.fn(req.payload || {}, ctx) || {};
        return { success: true, message: res.message || "", data: res.data === undefined ? null : res.data };
    } catch (err) {
        return failed_(action, err);
    }
}

function failed_(action, err) {
    if (err && err.isAppError) return { success: false, code: err.code, message: err.message };
    console.error("API " + action + ":", err && err.stack ? err.stack : err);
    return { success: false, code: "SERVER", message: "Something went wrong. Please try again." };
}

/* ---------- several reads in one request ---------- */

// Most of what a phone waits for is the trip to Google and the signing in, not the sheets: six screens
// asked for one by one cost six of each. Asked for together they cost one, and a sheet that several of
// them need is read once (REQ_CACHE_). The answers are the very same.
const MAX_READS_ = 40;

/**
 * Run a list of { action, payload } for someone already signed in. Only reads, and each one is checked
 * against its own list of roles, exactly as if it had been asked for by itself: one that is refused or
 * fails comes back as its own error and the others are answered. `role` on an item means "only if that
 * is my role" — at login the app doesn't know yet — and gives null otherwise.
 */
function runReads_(list, ctx) {
    const acts = actions_();
    return list.map((r) => {
        const name = r && typeof r.action === "string" ? r.action : "";
        if (r && r.role && r.role !== ctx.user.role) return null;
        try {
            const def = Object.prototype.hasOwnProperty.call(acts, name) ? acts[name] : null;
            if (!def || def.public || name === "load" || !Object.prototype.hasOwnProperty.call(READ_ACTIONS_, name)) fail_("Unknown action", "BAD_ACTION");
            if (def.roles.indexOf(ctx.user.role) < 0) fail_("You don't have permission to do this", "FORBIDDEN");
            const res = def.fn(r.payload || {}, ctx) || {};
            return { success: true, data: res.data === undefined ? null : res.data };
        } catch (err) {
            return failed_(name, err);
        }
    });
}

function checkReads_(list) {
    if (!Array.isArray(list) || !list.length) fail_("There is nothing to load", "BAD_REQUEST");
    if (list.length > MAX_READS_) fail_("Too much to load at once", "BAD_REQUEST");
    return list;
}

function apiLoad_(p, ctx) {
    return { data: runReads_(checkReads_(p.reads), ctx) };
}

function apiBootstrap_(p, ctx) {
    return { data: { user: publicUser_(ctx.user), settings: publicSettings_(ctx.user) } };
}
