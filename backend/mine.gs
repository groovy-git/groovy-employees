/**
 * A salesperson's own: their roster, who works with them, their final slips and their details.
 *
 * The employee is always the one their login is for (Users.employee_id, checked by authenticate_ on every
 * request) — never one named in the request. Nothing here returns anyone else's pay, paid offs, mobile
 * number or dates: of the others, only the names and shifts of those at the same kiosk or event that day.
 */

// their employee: authenticate_ found it; a read that came with the login carries it too
function myEmployee_(ctx) {
    if (ctx && ctx.employee) return ctx.employee;
    const s = salesEmployee_(ctx.user);
    if (s.error) fail_(s.error, "AUTH_EXPIRED");
    return s.employee;
}

/* ---------- roster ---------- */

const SHIFT_ORDER_ = { F: 0, M: 1, E: 2, "": 3 };

/**
 * One month of their roster:
 *   me      — their dates (events by id), employed from/to, and their paid offs (null when paid per event day)
 *   kiosks  — their own kiosk and any they have a shift at, with the timings
 *   events  — the events they are at, with place, timings and note
 *   with    — { day: [{ name, kiosk, shift } | { name, event }] }: the others at the same kiosk or event
 * `me` is null for a month they didn't work here.
 */
function myRosterData_(e, month) {
    const kiosks = rows_("Kiosks");
    const out = { month, today: todayStr_(), days: daysInMonth_(month), me: null, kiosks: [], events: [], with: {}, updated_at: "" };
    const usedK = {};
    if (e.kiosk_id) usedK[e.kiosk_id] = true;
    if (!eligibleFor_(e, month)) {
        out.kiosks = kiosks.filter((k) => usedK[k.id]).map(kioskOut_);
        return out;
    }
    const rows = {};
    rows_("Roster").forEach((r) => {
        if (r.month === month) rows[r.employee_id] = r;
    });
    const mine = rows[e.id];
    const span = employedSpan_(e, month);
    const days = daysInSpan_(mine ? mine.days : null, span);
    out.me = {
        id: e.id, name: e.name, emp_no: e.emp_no, kiosk_id: e.kiosk_id || 0, from: span.from, to: span.to, days,
        offs: payTypeOf_(e) !== "event" ? monthOffs_(e, month) : null,
    };
    out.updated_at = mine ? mine.updated_at : "";

    // where they are on each date
    const where = {};
    const usedE = {};
    Object.keys(days).forEach((d) => {
        const x = parseDay_(days[d]);
        x.parts.forEach((pt) => (usedK[pt.kiosk] = true));
        if (x.eventId) usedE[x.eventId] = true;
        where[d] = x;
    });

    // the others there those dates: a name and a shift, nothing more
    const emps = {};
    rows_("Employees").forEach((x) => (emps[x.id] = x));
    Object.keys(rows).forEach((id) => {
        const other = emps[id];
        if (!other || other.id === e.id || !eligibleFor_(other, month)) return;
        const theirs = daysInSpan_(rows[id].days, employedSpan_(other, month));
        Object.keys(where).forEach((d) => {
            if (!theirs[d]) return;
            const t = parseDay_(theirs[d]);
            const me = where[d];
            const list = [];
            me.parts.forEach((pt) => t.parts.filter((q) => q.kiosk === pt.kiosk).forEach((q) => list.push({ name: other.name, kiosk: q.kiosk, shift: q.shift })));
            if (me.eventId && t.eventId === me.eventId) list.push({ name: other.name, event: me.eventId });
            if (list.length) out.with[d] = (out.with[d] || []).concat(list);
        });
    });
    Object.keys(out.with).forEach((d) =>
        out.with[d].sort((a, b) => (a.event ? 1 : 0) - (b.event ? 1 : 0) || (a.kiosk || 0) - (b.kiosk || 0) || SHIFT_ORDER_[a.shift || ""] - SHIFT_ORDER_[b.shift || ""] || String(a.name).localeCompare(String(b.name))),
    );

    out.kiosks = kiosks.filter((k) => usedK[k.id]).map(kioskOut_);
    out.events = eventsInMonth_(month).filter((x) => usedE[x.id]);
    return out;
}

function apiMyRoster_(p, ctx) {
    return { data: myRosterData_(myEmployee_(ctx), rosterMonth_(p)) };
}

/* ---------- slips: final ones only ---------- */

function mySlipBrief_(s) {
    return {
        id: s.id, month: s.month, month_label: monthLabel_(s.month), net_salary: s.net_salary, earnings_total: s.earnings_total,
        deductions_total: s.deductions_total, pay_type: payTypeOf_(s), finalized_at: s.finalized_at,
    };
}

function apiMySlips_(p, ctx) {
    const e = myEmployee_(ctx);
    return {
        data: rows_("Salary_Slips")
            .filter((s) => s.employee_id === e.id && s.status === "final")
            .sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0))
            .map(mySlipBrief_),
    };
}

// one of their own final slips. Someone else's, or a draft, is as if there were none.
function mySlipRow_(ctx, id) {
    const e = myEmployee_(ctx);
    const s = findBy_("Salary_Slips", "id", Number(id));
    if (!s || s.employee_id !== e.id || s.status !== "final") fail_("Slip not found", "NOT_FOUND");
    return s;
}

/** The slip as it is emailed, in text. */
function apiMySlip_(p, ctx) {
    const s = mySlipRow_(ctx, p.id);
    return { data: { slip: mySlipBrief_(s), text: slipText_(s, itemsOf_(s.id)) } };
}

/** The slip's PDF, made as the emailed one is. Sent as data: the PDFs in Drive are private. */
function apiMySlipPdf_(p, ctx) {
    const s = mySlipRow_(ctx, p.id);
    const name = slipFileName_(s);
    const pdf = Utilities.newBlob(slipPdfHtml_(s, itemsOf_(s.id)), "text/html", name.replace(/\.pdf$/, ".html")).getAs("application/pdf");
    return { data: { name, base64: Utilities.base64Encode(pdf.getBytes()) } };
}

/* ---------- details ---------- */

/** What is on their profile about them, to read. No salary, rate, recurring lines or the admins' notes. */
function apiMyDetails_(p, ctx) {
    const e = myEmployee_(ctx);
    return {
        data: {
            emp_no: e.emp_no, name: e.name, designation: e.designation, location: e.location, kiosk: kioskName_(e.kiosk_id),
            doj: e.doj, dob: e.dob, phone: e.phone, alt_phone: e.alt_phone, email: e.email, address: e.address,
            paid: payTypeOf_(e), // how they are paid, not how much
        },
    };
}
