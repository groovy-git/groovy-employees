/**
 * Events: where salespeople go for a day or a few, outside the kiosks — an expo, a wedding, a mall
 * stall. Several can run on the same day, at different places. On the roster a person's date says which
 * one: "V7" is a day at event 7 (see roster.gs).
 *
 * Admins and managers both add and change them: an event says nothing about pay. One is deleted only
 * while nobody is on it, and its dates can't move away from someone who is.
 */

function eventOut_(x) {
    return { id: x.id, name: x.name, place: x.place, from: x.from, to: x.to, time: x.time, notes: x.notes };
}

// the events, or none before Setup has made their sheet — the roster still opens
function eventRows_() {
    try {
        return rows_("Events");
    } catch (e) {
        if (/Sheet 'Events' missing/.test(String(e && e.message))) return [];
        throw e;
    }
}

// "2026-12" and 5 → "2026-12-05"
function dateIn_(month, d) {
    return month + "-" + pad_(d, 2);
}

/** The events with at least one day in a month, earliest first. */
function eventsInMonth_(month) {
    const first = dateIn_(month, 1);
    const last = dateIn_(month, daysInMonth_(month));
    return eventRows_()
        .filter((x) => x.from <= last && x.to >= first)
        .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.name.localeCompare(b.name)))
        .map(eventOut_);
}

// "12–14 December 2026", "12 December 2026", "30 November – 2 December 2026"
function eventDates_(x) {
    const day = (s) => Number(s.slice(8, 10));
    const month = (s) => monthLabel_(s.slice(0, 7));
    if (x.from === x.to) return day(x.from) + " " + month(x.from);
    if (x.from.slice(0, 7) === x.to.slice(0, 7)) return day(x.from) + "–" + day(x.to) + " " + month(x.to);
    return day(x.from) + " " + month(x.from).split(" ")[0] + " – " + day(x.to) + " " + month(x.to);
}

/** Every roster date that is at an event: [{ employee_id, month, day, date }]. */
function eventUses_(id) {
    const out = [];
    rows_("Roster").forEach((r) =>
        Object.keys(r.days || {}).forEach((d) => {
            const p = parseDay_(r.days[d]);
            if (p && p.eventId === id) out.push({ employee_id: r.employee_id, month: r.month, day: Number(d), date: dateIn_(r.month, Number(d)) });
        }),
    );
    return out;
}

// "Asha on the 15th" for the first few of them
function usesWords_(uses) {
    const emps = indexBy_(rows_("Employees"), "id");
    const words = uses.slice(0, 3).map((u) => ((emps[u.employee_id] || {}).name || "Someone") + " on " + ordinal_(u.day) + " " + monthLabel_(u.month).split(" ")[0]);
    return words.join(", ") + (uses.length > 3 ? " and " + (uses.length - 3) + " more" : "");
}

/**
 * Add an event, or change one. payload: { id?, name, place, from, to, time, notes, month?, ev? }.
 * With `month` the reply also has that month's roster, so the screen shows the event at once.
 */
function apiSaveEvent_(p, ctx) {
    const one = (v, max) => str_(v).replace(/\s+/g, " ").slice(0, max);
    const name = one(p.name, 60);
    const place = one(p.place, 80);
    const from = str_(p.from);
    const to = str_(p.to) || from;
    const time = one(p.time, 40);
    const notes = str_(p.notes).slice(0, 200);
    if (!name) fail_("Enter the event's name");
    if (!place) fail_("Enter where it is");
    if (!validDate_(from)) fail_("Enter the first day");
    if (!validDate_(to)) fail_("Enter the last day");
    if (to < from) fail_("The last day can't be before the first");
    if (daysBetween_(from, to) > 61) fail_("An event can be at most two months long");
    return withLock_(() => {
        const now = nowStr_();
        const fields = { name, place, from, to, time, notes, updated_at: now, updated_by_name: ctx.user.name };
        let x;
        if (p.id) {
            x = eventRows_().find((r) => r.id === Number(p.id));
            if (!x) fail_("Event not found");
            const left = eventUses_(x.id).filter((u) => u.date < from || u.date > to);
            if (left.length) fail_(usesWords_(left) + (left.length === 1 ? " is" : " are") + " at " + x.name + " on a date it would no longer have. Take them off it first.");
            Object.assign(x, fields);
            updateRows_("Events", [x]);
            log_(ctx, "UPDATE", "Events", x.id, name + " — " + place + " — " + eventDates_(x));
        } else {
            sheet_("Events"); // before Setup has made it: say so
            x = Object.assign({ id: nextId_("Events"), created_at: now }, fields);
            appendRows_("Events", [x]);
            log_(ctx, "CREATE", "Events", x.id, name + " — " + place + " — " + eventDates_(x));
        }
        return { message: p.id ? "Event saved" : "Event added", data: { event: eventOut_(x), roster: validMonth_(p.month) ? rosterData_(p.month, p.ev) : null } };
    });
}

/** Delete an event nobody is on. payload: { id, month?, ev? } */
function apiDeleteEvent_(p, ctx) {
    return withLock_(() => {
        const x = eventRows_().find((r) => r.id === Number(p.id));
        if (!x) fail_("Event not found");
        const uses = eventUses_(x.id);
        if (uses.length) fail_(usesWords_(uses) + (uses.length === 1 ? " is" : " are") + " at " + x.name + ". Take them off it first.");
        emptyRows_("Events", [x._r]);
        log_(ctx, "DELETE", "Events", x.id, x.name + " — " + eventDates_(x));
        return { message: x.name + " deleted", data: { roster: validMonth_(p.month) ? rosterData_(p.month, p.ev) : null } };
    });
}
