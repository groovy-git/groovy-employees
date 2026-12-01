/**
 * The roster: who works where, month by month.
 *
 * One row per person per month. Its `days` say what each date is:
 *   "F1"     the full day at kiosk 1
 *   "M1"     the morning at kiosk 1, "E2" the evening at kiosk 2
 *   "M1,E2"  both, at different kiosks — a full day's work
 *   "O"      off
 *   "V"      at an event instead of the kiosk; "M1,V" and "E1,V" half the day at the kiosk, and an event
 * A date that isn't there hasn't been filled in.
 *
 * What it means for pay: an off is a day off, and a half shift on its own is half a day off. An event
 * instead of the kiosk is a day off there (half a day off with a half shift) and an event day. Everything
 * else is a day worked, whatever the kiosk's hours. The salary slip takes its days off and its event days
 * from here.
 *
 * Managers read and write the roster, so nothing in this file that they can call returns pay, phone
 * numbers, addresses or dates of birth.
 */

/* ---------- one date (pure: no sheet) ---------- */

/** "M1,E2" → { off: false, event: false, parts: [{ shift: "M", kiosk: 1 }, …] }; null when it isn't a roster date. */
function parseDay_(v) {
    const s = str_(v);
    if (s === "O") return { off: true, event: false, parts: [] };
    const parts = [];
    const tokens = s.split(",");
    const event = tokens[tokens.length - 1] === "V";
    if (event) tokens.pop();
    for (let i = 0; i < tokens.length; i++) {
        const m = /^([FME])([1-9]\d*)$/.exec(tokens[i]);
        if (!m) return null;
        parts.push({ shift: m[1], kiosk: Number(m[2]) });
    }
    if (parts.length > 2) return null;
    if (parts.length === 2 && (parts[0].shift === "F" || parts[1].shift === "F" || parts[0].shift === parts[1].shift)) return null;
    if (event && (parts.length > 1 || (parts.length && parts[0].shift === "F"))) return null; // a full day leaves no room for one
    return { off: false, event, parts };
}

/**
 * A date as it is stored: "" to clear it, null if it makes no sense. Morning comes before evening, and
 * both at the same kiosk is simply the full day there.
 */
function cleanDay_(v) {
    if (str_(v) === "") return "";
    const d = parseDay_(v);
    if (!d) return null;
    if (d.off) return "O";
    if (d.parts.length === 2) {
        const m = d.parts.filter((x) => x.shift === "M")[0];
        const e = d.parts.filter((x) => x.shift === "E")[0];
        return m.kiosk === e.kiosk ? "F" + m.kiosk : "M" + m.kiosk + ",E" + e.kiosk;
    }
    if (!d.parts.length) return "V";
    return d.parts[0].shift + d.parts[0].kiosk + (d.event ? ",V" : "");
}

// how much of a day off at the kiosk this is: 1, 0.5 (one half shift, with or without an event) or 0
function dayOff_(v) {
    const d = parseDay_(v);
    if (!d) return 0;
    if (d.off || (d.event && !d.parts.length)) return 1;
    return d.parts.length === 1 && d.parts[0].shift !== "F" ? 0.5 : 0;
}

/**
 * A month's roster as a salary slip's marks.
 *
 * `span` is the days they were employed, `holidays` how many paid offs they have. The paid ones go to the
 * offs first, in date order, then to the days at an event, then to the half shifts; the rest are unpaid —
 * which is always what checkOff_ asks for, and comes to the same money in any order. `events` are the
 * dates the slip itself has as event days: one the roster has as off is both, one it has as a full day is
 * an event as well as that.
 *
 * { marks, off: whole days off without an event, half: half days without one, event: event days,
 *   onTop: the event dates on a full day, blank: dates not filled in }
 */
function rosterMarks_(days, span, holidays, events) {
    const out = { marks: {}, off: 0, half: 0, event: 0, onTop: [], blank: 0 };
    const list = [];
    for (let d = span.from; d <= span.to; d++) {
        const v = days ? days[String(d)] : "";
        const day = parseDay_(v);
        if (!day) out.blank++;
        const off = dayOff_(v);
        const event = !!((day && day.event) || (events && events[String(d)]));
        if (event) out.event++;
        if (off) list.push({ d, off, event });
        else if (event) {
            out.marks[String(d)] = "event";
            out.onTop.push(d);
        }
    }
    let left = num_(holidays);
    const pay = (off, event) =>
        list.filter((x) => x.off === off && x.event === event).forEach((x) => {
            const paid = left >= off;
            if (paid) left = r2_(left - off);
            out.marks[String(x.d)] = (paid ? "paid" : "unpaid") + (off === 1 ? "" : "_half") + (event ? "+event" : "");
        });
    pay(1, false);
    pay(1, true);
    pay(0.5, false);
    pay(0.5, true);
    out.off = list.filter((x) => x.off === 1 && !x.event).length;
    out.half = list.filter((x) => x.off < 1 && !x.event).length;
    return out;
}

/* ---------- reading ---------- */

function rosterRow_(employeeId, month) {
    return rows_("Roster").find((r) => r.employee_id === employeeId && r.month === month) || null;
}

/** How many paid offs someone has in a month: that month's own number, or their usual one. */
function monthOffs_(e, month) {
    const row = rosterRow_(e.id, month);
    const own = row ? str_(row.offs) : "";
    return own !== "" ? num_(own) : paidHolidaysFor_(e);
}

// only the dates they were employed: a leaving date entered later makes the rest of the month go away
function daysInSpan_(days, span) {
    const out = {};
    for (let d = span.from; d <= span.to; d++) {
        const v = days ? cleanDay_(days[String(d)]) : "";
        if (v) out[String(d)] = v;
    }
    return out;
}

/**
 * A month of the roster: the kiosks, and everyone who is on it — a kiosk on their profile, or shifts
 * already there. Only what the roster needs; see the note at the top about pay.
 *
 * `ev`: the app knows about events. One from before them can't read "V", so it is sent what the date is
 * at the kiosk: off, or the half shift. If it changes that date, the save is refused as a conflict.
 */
function rosterData_(month, ev) {
    const rows = {};
    rows_("Roster").forEach((r) => {
        if (r.month === month) rows[r.employee_id] = r;
    });
    const used = {};
    const people = rows_("Employees")
        .filter((e) => eligibleFor_(e, month) && (e.kiosk_id || (rows[e.id] && Object.keys(rows[e.id].days || {}).length)))
        .map((e) => {
            const row = rows[e.id];
            const span = employedSpan_(e, month);
            const days = daysInSpan_(row ? row.days : null, span);
            Object.keys(days).forEach((d) => parseDay_(days[d]).parts.forEach((x) => (used[x.kiosk] = true)));
            if (!ev) Object.keys(days).forEach((d) => (days[d] = days[d] === "V" ? "O" : days[d].replace(/,V$/, "")));
            if (e.kiosk_id) used[e.kiosk_id] = true;
            const monthly = payTypeOf_(e) !== "event";
            return {
                id: e.id, emp_no: e.emp_no, name: e.name, kiosk_id: e.kiosk_id || 0, from: span.from, to: span.to, days,
                // null: no paid offs, because they are paid for the days they work
                offs: monthly ? monthOffs_(e, month) : null,
                offs_usual: monthly ? paidHolidaysFor_(e) : null,
                offs_own: monthly && row ? str_(row.offs) : "",
            };
        })
        .sort((a, b) => a.emp_no - b.emp_no);
    let last = null;
    Object.keys(rows).forEach((id) => {
        if (!last || rows[id].updated_at > last.updated_at) last = rows[id];
    });
    return {
        month, today: todayStr_(), days: daysInMonth_(month),
        kiosks: rows_("Kiosks").filter((k) => k.active || used[k.id]).map(kioskOut_),
        people,
        updated_at: last ? last.updated_at : "", updated_by: last ? last.updated_by_name : "",
    };
}

function rosterMonth_(p) {
    const month = str_(p.month);
    if (!validMonth_(month)) fail_("Choose the month");
    return month;
}

function apiGetRoster_(p, ctx) {
    return { data: rosterData_(rosterMonth_(p), p.ev) };
}

/* ---------- writing ---------- */

/**
 * Save the dates that were changed.
 * payload: { month, changes: [{ employee_id, day, v, was }] } — `was` is what the app had loaded.
 *
 * Only those dates are written, so two people can fill in different dates at once. If one of the same
 * dates was changed by someone else in the meantime, nothing is saved (code CONFLICT) and the app shows
 * what it is now.
 */
function apiSaveRoster_(p, ctx) {
    const month = rosterMonth_(p);
    const changes = Array.isArray(p.changes) ? p.changes : [];
    if (!changes.length) fail_("There is nothing to save");
    if (changes.length > 5000) fail_("Too many changes at once");
    return withLock_(() => {
        const emps = indexBy_(rows_("Employees"), "id");
        const kiosks = indexBy_(rows_("Kiosks"), "id");
        const rows = {};
        rows_("Roster").forEach((r) => {
            if (r.month === month) rows[r.employee_id] = r;
        });
        const days = {}; // employee id → their dates as they will be
        const conflicts = [];
        changes.forEach((c) => {
            const e = emps[Number(c && c.employee_id)];
            if (!e) fail_("Employee not found");
            if (!rows[e.id] && !e.kiosk_id) fail_(e.name + " is not on the roster. Choose a kiosk on their profile first.");
            if (!eligibleFor_(e, month)) fail_(e.name + " was not employed in " + monthLabel_(month));
            const span = employedSpan_(e, month);
            const d = Number(c.day);
            if (!(d >= 1 && d <= daysInMonth_(month)) || Math.floor(d) !== d) fail_("That is not a date in " + monthLabel_(month));
            const v = cleanDay_(c.v);
            if (v === null) fail_("That is not a shift");
            if (v && (d < span.from || d > span.to)) fail_(e.name + " was not employed on " + d + " " + monthLabel_(month));
            const before = daysInSpan_(rows[e.id] ? rows[e.id].days : null, span)[String(d)] || "";
            if (before !== (cleanDay_(c.was) || "")) conflicts.push(e.name + " on the " + ordinal_(d));
            // a closed kiosk keeps the shifts it has; it gets no new ones
            const had = {};
            if (before) parseDay_(before).parts.forEach((x) => (had[x.shift + x.kiosk] = true));
            if (v)
                parseDay_(v).parts.forEach((x) => {
                    const k = kiosks[x.kiosk];
                    if (!k) fail_("Kiosk not found");
                    if (!k.active && !had[x.shift + x.kiosk]) fail_(k.name + " is closed");
                });
            if (!days[e.id]) days[e.id] = Object.assign({}, rows[e.id] ? rows[e.id].days : null);
            if (v) days[e.id][String(d)] = v;
            else delete days[e.id][String(d)];
        });
        if (conflicts.length)
            fail_(
                "Someone else changed " + conflicts.slice(0, 3).join(", ") + (conflicts.length > 3 ? " and " + (conflicts.length - 3) + " more" : "") +
                    " after you opened this. Nothing was saved.",
                "CONFLICT",
            );
        writeRoster_(month, Object.keys(days).map((id) => ({ employee_id: Number(id), days: days[id] })), rows, ctx);
        const names = Object.keys(days).map((id) => emps[id].name);
        log_(ctx, "UPDATE", "Roster", month, monthLabel_(month) + " — " + changes.length + (changes.length === 1 ? " date: " : " dates: ") + names.join(", ").slice(0, 200));
        return { message: "Roster saved", data: rosterData_(month, p.ev) };
    });
}

// inside the lock: `sets` are { employee_id, days } and/or { employee_id, offs }; `rows` the month's rows
function writeRoster_(month, sets, rows, ctx) {
    const stamp = { updated_by: ctx.user.id, updated_by_name: ctx.user.name, updated_at: nowStr_() };
    const fresh = [];
    const changed = [];
    let id = 0;
    sets.forEach((s) => {
        const row = rows[s.employee_id];
        if (row) changed.push(Object.assign(row, s, stamp));
        else {
            id = id ? id + 1 : nextId_("Roster");
            fresh.push(Object.assign({ id, month, days: {}, offs: "" }, s, stamp));
        }
    });
    if (changed.length) updateRows_("Roster", changed);
    appendRows_("Roster", fresh);
}

/** How many paid offs someone has in this month alone; blank = their usual number. Admins only: it is pay. */
function apiSetRosterOffs_(p, ctx) {
    const month = rosterMonth_(p);
    const raw = str_(p.offs);
    const n = Number(raw);
    if (raw !== "" && (isNaN(n) || n < 0 || n > 31 || !isHalfStep_(n))) fail_("Offs must be 0 or more, in whole or half days");
    const offs = raw === "" ? "" : String(n);
    return withLock_(() => {
        const e = findBy_("Employees", "id", Number(p.employee_id));
        if (!e) fail_("Employee not found");
        if (payTypeOf_(e) === "event") fail_(e.name + " is paid per event day and has no paid offs");
        if (!eligibleFor_(e, month)) fail_(e.name + " was not employed in " + monthLabel_(month));
        const row = rosterRow_(e.id, month);
        const rows = {};
        if (row) rows[e.id] = row;
        writeRoster_(month, [{ employee_id: e.id, offs }], rows, ctx);
        log_(ctx, "UPDATE", "Roster", month, e.name + " — " + monthLabel_(month) + " — " + (offs === "" ? "usual paid offs" : offs + " paid offs"));
        return { message: "Offs saved", data: rosterData_(month, p.ev) };
    });
}

/* ---------- the salary slip's days off ---------- */

/**
 * What someone's roster makes of their slip: what rosterMarks_ gives, and `holidays`. null when there is
 * nothing to go by — no dates filled in, or paid per event day.
 */
function rosterForSlip_(e, month, events) {
    if (!e || payTypeOf_(e) === "event") return null;
    const row = rosterRow_(e.id, month);
    if (!row) return null;
    const span = employedSpan_(e, month);
    const days = daysInSpan_(row.days, span);
    if (!Object.keys(days).length) return null;
    const holidays = monthOffs_(e, month);
    return Object.assign({ holidays }, rosterMarks_(days, span, holidays, events));
}

// the slip's days off become the roster's, and its event days are counted from the dates when there are any
function putRosterOnSlip_(s, r) {
    const c = countsFromMarks_(r.marks);
    s.paid_holidays = r.holidays;
    s.day_marks = Object.keys(r.marks).length ? r.marks : null;
    if (c.event) s.event_days = c.event;
    OFF_KEYS_.forEach((k) => (s[k] = c[k]));
    s.unpaid_days = r2_(c.unpaid_off + c.unpaid_half / 2);
    s.days_off = r2_(c.paid_off + c.paid_half / 2 + s.unpaid_days);
}

/**
 * A new draft takes its days off from the roster, but only from one with every date filled in: on a
 * half-made roster the dates still to come would read as worked, and paid offs as not taken.
 */
function startFromRoster_(s, e) {
    const r = rosterForSlip_(e, s.month);
    if (r && !r.blank) putRosterOnSlip_(s, r);
}

// the dates a slip has marked as event days, whatever they are at the kiosk
function eventMarks_(s) {
    const out = {};
    Object.keys(s.day_marks || {}).forEach((d) => {
        const parts = markParts_(s.day_marks[d]);
        if (parts && parts.event) out[d] = "event";
    });
    return out;
}

/** For the slip's screen: what the roster says, and whether the draft already says the same. */
function rosterOnSlip_(s, e) {
    if (s.status !== "draft" || payTypeOf_(s) === "event") return null;
    const r = rosterForSlip_(e, s.month, eventMarks_(s));
    if (!r) return null;
    // the same days: whole or half, at an event or not. Which of them are the paid ones is the admin's choice
    // on the slip, and makes no difference to the money — only how many are.
    const key = (m) => Object.keys(m || {}).sort().map((d) => d + String(m[d]).replace(/^(un)?paid/, "off")).join();
    const now = offCounts_(s);
    const want = countsFromMarks_(r.marks);
    return {
        off: r.off, half: r.half, event: r.event, blank: r.blank, holidays: r.holidays,
        same: key(s.day_marks) === key(r.marks) && num_(s.paid_holidays) === r.holidays && OFF_KEYS_.every((k) => now[k] === want[k]) && (!want.event || s.event_days === want.event),
    };
}

/** Draft slip: the days off and event days become the roster's. Base, lines and the note stay. */
function apiFillSlipFromRoster_(p, ctx) {
    return withLock_(() => {
        const s = findBy_("Salary_Slips", "id", Number(p.id));
        if (!s) fail_("Slip not found", "NOT_FOUND");
        if (s.status !== "draft") fail_("This slip is final. Reopen it to make changes.");
        const e = findBy_("Employees", "id", s.employee_id);
        if (!e) fail_("Employee not found");
        stampEmployee_(s, e);
        const events = cleanMarks_(eventMarks_(s), s.month, payTypeOf_(s), slipSpan_(s));
        const r = payTypeOf_(s) === "event" ? null : rosterForSlip_(e, s.month, events);
        if (!r) fail_(e.name + " has no roster for " + monthLabel_(s.month));
        const ev = itemsOf_(s.id).find((i) => i.auto && i.category === EVENT_CATEGORY_);
        const had = s.event_days || 0;
        putRosterOnSlip_(s, r);
        // an amount typed over the worked-out one is for the event days there were: with another number of
        // them it is worked out again
        const typed = ev && s.event_days === had ? ev.amount : noRate_(s) ? 0 : "";
        const c = computeSlip_(
            s.base_salary, s.salary_days, s.paid_holidays, offCounts_(s),
            itemsOf_(s.id).filter((i) => !i.auto), { event_amount: typed },
            { type: payTypeOf_(s), days: s.event_days, rate: s.event_rate },
        );
        applyFigures_(s, c);
        checkSpan_(s);
        s.updated_at = nowStr_();
        updateRows_("Salary_Slips", [s]);
        writeItems_(s.id, c.items);
        log_(ctx, "UPDATE", "Salary_Slips", s.id, s.employee_name + " — " + monthLabel_(s.month) + " — days off from the roster — net " + s.net_salary);
        const notes = [];
        if (r.onTop.length) notes.push("Event as well as a full day at the kiosk: " + r.onTop.map(ordinal_).join(", ") + ".");
        if (had && had !== s.event_days) notes.push("Event days are now " + s.event_days + ", counted from the dates (it was " + had + ").");
        if (noRate_(s)) notes.push("Enter the rate for an event day.");
        return { message: ["Days off taken from the roster."].concat(notes).join(" "), data: slipDetail_(s) };
    });
}
