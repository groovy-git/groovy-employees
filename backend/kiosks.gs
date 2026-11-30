/**
 * Kiosks: where the salespeople work, and the hours their shifts are made from.
 *
 *   Full    = open to close
 *   Morning = open to mid
 *   Evening = mid to close
 *
 * A kiosk is never deleted, because rosters already made refer to it. It is closed instead: it stays on
 * those rosters and can't be given any new shifts.
 */

// "08:30" → 510; -1 when it isn't a time of day
function minutes_(t) {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(t || ""));
    return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}

// 510 → "08:30"
function hhmm_(min) {
    return pad_(Math.floor(min / 60), 2) + ":" + pad_(min % 60, 2);
}

function kioskOut_(k) {
    return { id: k.id, name: k.name, open: k.open, mid: k.mid, close: k.close, active: k.active ? 1 : 0 };
}

function kioskName_(id) {
    const k = id ? findBy_("Kiosks", "id", id) : null;
    return k ? k.name : "";
}

function apiListKiosks_(p, ctx) {
    const people = {};
    rows_("Employees").forEach((e) => {
        if (e.kiosk_id && e.status !== "left") people[e.kiosk_id] = (people[e.kiosk_id] || 0) + 1;
    });
    return { data: rows_("Kiosks").map((k) => Object.assign(kioskOut_(k), { people: people[k.id] || 0 })) };
}

/** Add a kiosk, or change one. `mid` left blank is worked out: halfway between opening and closing. */
function apiSaveKiosk_(p, ctx) {
    const name = str_(p.name).replace(/\s+/g, " ").slice(0, 40);
    const open = minutes_(p.open);
    const close = minutes_(p.close);
    if (!name) fail_("Name is required");
    if (open < 0) fail_("Enter the opening time");
    if (close < 0) fail_("Enter the closing time");
    if (close <= open) fail_("Closing time must be after opening time");
    const mid = str_(p.mid) === "" ? Math.round((open + close) / 2) : minutes_(p.mid);
    if (mid <= open || mid >= close) fail_("The time the half shifts change must be between opening and closing");

    return withLock_(() => {
        const dup = rows_("Kiosks").find((k) => k.name.toLowerCase() === name.toLowerCase() && k.id !== Number(p.id || 0));
        if (dup) fail_("There is already a kiosk called " + dup.name);
        const now = nowStr_();
        const fields = { name, open: hhmm_(open), mid: hhmm_(mid), close: hhmm_(close), updated_at: now };
        const hours = fields.open + "–" + fields.mid + "–" + fields.close;
        if (p.id) {
            const k = findBy_("Kiosks", "id", Number(p.id));
            if (!k) fail_("Kiosk not found");
            Object.assign(k, fields);
            updateRows_("Kiosks", [k]);
            log_(ctx, "UPDATE", "Kiosks", k.id, name + " " + hours);
            return { message: "Kiosk saved", data: kioskOut_(k) };
        }
        const k = Object.assign({ id: nextId_("Kiosks"), active: 1, created_at: now }, fields);
        appendRows_("Kiosks", [k]);
        log_(ctx, "CREATE", "Kiosks", k.id, name + " " + hours);
        return { message: "Kiosk added", data: kioskOut_(k) };
    });
}

/** Close a kiosk, or open it again. */
function apiToggleKiosk_(p, ctx) {
    return withLock_(() => {
        const k = findBy_("Kiosks", "id", Number(p.id));
        if (!k) fail_("Kiosk not found");
        k.active = k.active ? 0 : 1;
        k.updated_at = nowStr_();
        updateRows_("Kiosks", [k]);
        log_(ctx, k.active ? "REOPEN" : "CLOSE", "Kiosks", k.id, k.name);
        return { message: k.active ? k.name + " is open again" : k.name + " closed", data: kioskOut_(k) };
    });
}
