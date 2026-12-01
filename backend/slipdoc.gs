/**
 * The slip as a document: plain text (shown in the app, shared, and the body of the email) and a PDF
 * filed in Google Drive:
 *
 *   <folder of the Sheet>/Salary_Slips/FY 2026-27/09/3-Asha-2026-09.pdf
 *
 * Both are made here on the server from the saved slip, so there is one version of each and the app
 * only shows them. Files stay private to the account that owns the Sheet.
 */

const SLIP_ROOT_ = "Salary_Slips";
const SHORT_MONTHS_ = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* ---------- money, words, dates ---------- */

// "1234567" → "12,34,567"
function groupIndian_(digits) {
    if (digits.length <= 3) return digits;
    const parts = [digits.slice(-3)];
    let rest = digits.slice(0, -3);
    while (rest.length > 2) {
        parts.unshift(rest.slice(-2));
        rest = rest.slice(0, -2);
    }
    if (rest) parts.unshift(rest);
    return parts.join(",");
}

// ₹1,23,456 — paise only when there are any
function money_(n, symbol) {
    const v = r2_(Math.abs(num_(n)));
    const whole = Math.floor(v);
    const paise = Math.round((v - whole) * 100);
    return (num_(n) < 0 ? "-" : "") + (symbol === undefined ? setting_("currency_symbol") : symbol) + groupIndian_(String(whole)) + (paise ? "." + pad_(paise, 2) : "");
}

const ONES_ = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS_ = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below100_(n) {
    if (n < 20) return ONES_[n];
    return TENS_[Math.floor(n / 10)] + (n % 10 ? "-" + ONES_[n % 10] : "");
}

function below1000_(n) {
    const h = Math.floor(n / 100);
    return [h ? ONES_[h] + " Hundred" : "", below100_(n % 100)].filter(Boolean).join(" ");
}

/** A whole number in words, the Indian way: 1,23,45,678 → One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight. */
function inWords_(n) {
    n = Math.floor(Math.abs(num_(n)));
    if (n === 0) return "Zero";
    const crore = Math.floor(n / 10000000);
    const lakh = Math.floor((n % 10000000) / 100000);
    const thousand = Math.floor((n % 100000) / 1000);
    return [
        crore ? inWords_(crore) + " Crore" : "",
        lakh ? below100_(lakh) + " Lakh" : "",
        thousand ? below100_(thousand) + " Thousand" : "",
        below1000_(n % 1000),
    ].filter(Boolean).join(" ");
}

// "Rupees Fourteen Thousand Fifty only"
function amountInWords_(n, symbol) {
    const v = r2_(Math.abs(num_(n)));
    const whole = Math.floor(v);
    const paise = Math.round((v - whole) * 100);
    const rupees = (symbol === undefined ? setting_("currency_symbol") : symbol) === "₹";
    return (rupees ? "Rupees " : "") + inWords_(whole) + (paise ? (rupees ? " and " + below100_(paise) + " Paise" : " and " + pad_(paise, 2) + "/100") : "") + " only";
}

// "2024-01-12" (or a full timestamp) → "12 Jan 2024"
function niceDate_(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
    return m ? Number(m[3]) + " " + SHORT_MONTHS_[Number(m[2]) - 1] + " " + m[1] : "";
}

function daysLabel_(n) {
    return n === 0.5 ? "half day" : n + (n === 1 ? " day" : " days");
}

/**
 * What the days off came to: "3 (1 paid holiday, 2 unpaid)", "1 (paid holiday)", "0 (holiday not taken, paid extra)",
 * and — half a holiday left beside a whole unpaid day — "1.5 (0.5 paid, 1 unpaid, half day of holiday not taken, paid extra)".
 */
function daysOffNote_(s) {
    const off = s.days_off;
    const paid = s.paid_holidays;
    const unpaid = s.unpaid_days;
    const used = Math.max(0, r2_(off - unpaid));
    const unused = Math.max(0, r2_(paid - used));
    if (!paid) return off + (off ? " (unpaid)" : "");
    if (unpaid > 0 && unused > 0) return off + " (" + used + " paid, " + unpaid + " unpaid, " + daysLabel_(unused) + " of holiday not taken, paid extra)";
    if (unpaid > 0) return off + " (" + paid + " paid holiday" + (paid === 1 ? "" : "s") + ", " + unpaid + " unpaid)";
    if (unused > 0) return off + " (" + (off ? daysLabel_(unused) + " of holiday" : "holiday") + " not taken, paid extra)";
    return off + " (paid holiday" + (paid === 1 ? "" : "s") + ")";
}

// 1 → "1st", 2 → "2nd", 3 → "3rd", 11 → "11th", 22 → "22nd"
function ordinal_(n) {
    const t = n % 100;
    return n + (t >= 11 && t <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
}

// the dates marked on a slip, by kind, in the order they are printed
const MARK_LABELS_ = [
    ["paid", "Paid off"],
    ["paid_half", "Paid ½ off"],
    ["unpaid", "Unpaid off"],
    ["unpaid_half", "Unpaid ½ off"],
    ["event", "Event days"],
];

/**
 * [[label, ["2nd", "24th"]], …] for each kind with dates marked — none for a slip without dates. A day
 * away from the kiosk at an event is under both: "Unpaid off" and "Event days".
 */
function markLines_(s) {
    const marks = s.day_marks || {};
    const days = Object.keys(marks).map(Number).sort((a, b) => a - b);
    const is = (d, kind) => {
        const parts = markParts_(marks[d]);
        return !!parts && (kind === "event" ? parts.event : parts.off === kind);
    };
    return MARK_LABELS_.map((k) => [k[1], days.filter((d) => is(d, k[0])).map(ordinal_)]).filter((l) => l[1].length);
}

// "  Unpaid off : 3rd, 25th" — dates past the slip's width carry on below, lined up under the first
function datesRows_(prefix, dates) {
    const indent = new Array(prefix.length + 1).join(" ");
    const rows = [];
    let row = prefix;
    let fresh = true; // nothing after the prefix yet
    dates.forEach((d, i) => {
        const piece = d + (i < dates.length - 1 ? "," : "");
        if (!fresh && (row + " " + piece).length > TEXT_WIDTH_) {
            rows.push(row);
            row = indent;
            fresh = true;
        }
        row += (fresh ? "" : " ") + piece;
        fresh = false;
    });
    rows.push(row);
    return rows;
}

/**
 * A line as the slip prints it. The app's own lines say what they were worked out from:
 * "Unpaid leave (2 days)", "Event pay (5 days × ₹800)". If the amount of an event line was typed over,
 * the "× rate" is left off, since the sum would no longer add up.
 */
function lineLabel_(i, s, symbol) {
    if (!i.auto || !i.qty) return i.label || i.category;
    if (i.category === EVENT_CATEGORY_) {
        const days = i.qty + (i.qty === 1 ? " day" : " days");
        const rate = s ? s.event_rate || 0 : 0;
        return i.label + " (" + days + (rate && r2_(i.qty * rate) === i.amount ? " × " + money_(rate, symbol) : "") + ")";
    }
    return i.label + " (" + daysLabel_(i.qty) + ")";
}

/* ---------- plain text ---------- */

// wide enough for "Event pay (12 days × ₹1,200)" beside its amount, narrow enough for a phone
const TEXT_WIDTH_ = 38;

// label on the left, amount on the right; a label too long for the line just pushes the amount along
function textRow_(label, amount) {
    const gap = TEXT_WIDTH_ - label.length - amount.length;
    return label + (gap >= 2 ? new Array(gap + 1).join(" ") : "  ") + amount;
}

// the dates of each kind of day off, indented under "Days off": "  Unpaid off : 3rd, 25th" — only for a
// slip from before slips kept their days (daysRows_ lines them up with the rest of its block)
function offMarkRows_(marked) {
    const off = marked.filter((l) => l[0] !== "Event days");
    const width = Math.max.apply(null, off.map((l) => l[0].length).concat(0));
    const rows = [];
    off.forEach((l) => datesRows_("  " + l[0] + new Array(width - l[0].length + 1).join(" ") + " : ", l[1]).forEach((r) => rows.push(r)));
    return rows;
}

// "(from 10th)", "(to 20th)", "(10th to 20th)" when the days employed were part of the month
function spanNote_(span, month) {
    const whole = daysInMonth_(month);
    if (span.from > 1 && span.to < whole) return " (" + ordinal_(span.from) + " to " + ordinal_(span.to) + ")";
    if (span.from > 1) return " (from " + ordinal_(span.from) + ")";
    if (span.to < whole) return " (to " + ordinal_(span.to) + ")";
    return "";
}

/**
 * The slip's days, as the text prints them:
 *   Number of days : 30
 *   Worked days    : 26
 *   Days off       : 4 (1 paid holiday, 3 unpaid)
 *   Paid off       : 2nd                              ← the dates of each kind marked, lined up
 *   Unpaid off     : 3rd, 25th
 *   Unpaid ½ off   : 4th, 27th
 *   Paid days      : 27 (30 - 3 unpaid)
 *   Event days     : 5th, 12th                         ← when the dates were marked
 * Someone paid per event day worked their event days, and has no days off and no paid days.
 */
function daysRows_(s, span) {
    const label = (l) => l + new Array(14 - l.length + 1).join(" ") + " : ";
    const d = slipDays_(s);
    const marked = markLines_(s);
    const eventMarked = marked.filter((l) => l[0] === "Event days")[0];
    const rows = [label("Number of days") + span.days + spanNote_(span, s.month)];
    if (payTypeOf_(s) !== "event") {
        rows.push(label("Worked days") + d.worked_days);
        rows.push(label("Days off") + daysOffNote_(s));
        // the dates of each kind, in the same column as everything else in the block
        marked.filter((l) => l[0] !== "Event days").forEach((l) => datesRows_(label(l[0]), l[1]).forEach((r) => rows.push(r)));
        rows.push(label("Paid days") + d.paid_days + (s.unpaid_days > 0 ? " (" + span.days + " - " + s.unpaid_days + " unpaid)" : ""));
    } else rows.push(label("Worked days") + d.worked_days + " (event days)");
    if (eventMarked) datesRows_(label("Event days"), eventMarked[1]).forEach((r) => rows.push(r));
    return rows;
}

function slipText_(s, items) {
    const biz = settingsMap_();
    const sym = biz.currency_symbol;
    const m = (n) => money_(n, sym);
    const earnings = items.filter((i) => i.kind === "earning");
    const deductions = items.filter((i) => i.kind === "deduction");
    const lines = [];
    // someone paid per event day has no base and no days off: neither is printed
    const monthly = payTypeOf_(s) !== "event";
    if (s.status !== "final") lines.push("*** DRAFT - not final ***", "");
    lines.push(String(biz.business_name || "").toUpperCase());
    lines.push("Salary Slip - " + monthLabel_(s.month));
    lines.push("");
    lines.push("Employee : " + s.employee_name + " (Emp No. " + s.emp_no + ")");
    lines.push("Role     : " + s.designation);
    if (s.location) lines.push("Location : " + s.location);
    if (s.doj) lines.push("Joined   : " + niceDate_(s.doj));
    const span = slipSpan_(s);
    if (span) {
        // the days, in a block of their own: Number of days, Worked days, Days off, Paid days, Event days
        lines.push("");
        daysRows_(s, span).forEach((r) => lines.push(r));
    } else {
        // a slip from before slips kept their days: as it always read
        const marked = markLines_(s);
        const eventMarked = marked.filter((l) => l[0] === "Event days")[0];
        if (monthly) {
            lines.push("Days off : " + daysOffNote_(s));
            offMarkRows_(marked).forEach((r) => lines.push(r));
        }
        if (eventMarked) datesRows_("Event days : ", eventMarked[1]).forEach((r) => lines.push(r));
    }
    lines.push("");
    lines.push("EARNINGS");
    if (monthly) lines.push(textRow_("Base salary", m(s.base_salary)));
    earnings.forEach((i) => lines.push(textRow_(lineLabel_(i, s, sym), m(i.amount))));
    if (monthly || earnings.length) lines.push(textRow_("Total earnings", m(r2_(s.base_salary + s.earnings_total))));
    else lines.push("None");
    lines.push("");
    lines.push("DEDUCTIONS");
    if (deductions.length) {
        deductions.forEach((i) => lines.push(textRow_(lineLabel_(i, s, sym), m(i.amount))));
        lines.push(textRow_("Total deductions", m(s.deductions_total)));
    } else lines.push("None");
    lines.push("");
    lines.push(textRow_("NET SALARY", m(s.net_salary)));
    if (s.net_salary >= 0) lines.push(amountInWords_(s.net_salary, sym));
    if (s.notes) lines.push("", "Note: " + s.notes);
    lines.push("");
    lines.push("Generated on " + niceDate_(s.finalized_at || todayStr_()) + ".");
    if (biz.slip_footer) lines.push(biz.slip_footer);
    return lines.join("\n");
}

/* ---------- Drive folders (found by name every run, never remembered by id) ---------- */

function subFolder_(parent, name) {
    const it = parent.getFoldersByName(name);
    while (it.hasNext()) {
        const f = it.next();
        if (!f.isTrashed()) return f;
    }
    return parent.createFolder(name);
}

// the folder that holds the Sheet (My Drive itself if it isn't in a folder)
function sheetFolder_() {
    const parents = DriveApp.getFileById(ss_().getId()).getParents();
    return parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
}

// "FY 2026-27" — April to March
function fyFolderName_(dateStr) {
    const y = parseInt(String(dateStr).slice(0, 4), 10);
    const start = parseInt(String(dateStr).slice(5, 7), 10) >= 4 ? y : y - 1;
    return "FY " + start + "-" + pad_((start + 1) % 100, 2);
}

// Salary_Slips/FY 2026-27/09 — every level is made by the first slip that needs it
function slipFolder_(month) {
    return subFolder_(subFolder_(subFolder_(sheetFolder_(), SLIP_ROOT_), fyFolderName_(month)), month.slice(5, 7));
}

/**
 * "3-Asha-2026-09.pdf": employee number, first name, salary month.
 * The number is what makes it unique; the name is only there so a person can read the folder.
 */
function slipFileName_(s) {
    const first = (str_(s.employee_name).split(/\s+/)[0] || "").replace(/[^A-Za-z0-9]/g, "") || "Employee";
    return s.emp_no + "-" + first + "-" + s.month + ".pdf";
}

function pdfFileId_(url) {
    const m = /\/d\/([A-Za-z0-9_-]+)/.exec(String(url || "")) || /[?&]id=([A-Za-z0-9_-]+)/.exec(String(url || ""));
    return m ? m[1] : "";
}

function trashPdf_(url) {
    try {
        DriveApp.getFileById(pdfFileId_(url)).setTrashed(true);
    } catch (e) {
        console.warn("trashPdf_", e);
    }
}

/**
 * File the slip's PDF and remember its link. An earlier file for the same slip — its own, or one left
 * under the same name — goes to Drive's bin first, so a month's folder never holds two versions.
 */
function saveSlipPdf_(s) {
    const items = itemsOf_(s.id);
    const name = slipFileName_(s);
    const folder = slipFolder_(s.month);
    if (s.pdf_url) trashPdf_(s.pdf_url);
    const old = folder.getFilesByName(name);
    while (old.hasNext()) old.next().setTrashed(true);
    const pdf = Utilities.newBlob(slipPdfHtml_(s, items), "text/html", name.replace(/\.pdf$/, ".html")).getAs("application/pdf").setName(name);
    s.pdf_url = folder.createFile(pdf).getUrl();
    setCell_("Salary_Slips", s, "pdf_url");
    return s.pdf_url;
}

/* ---------- PDF (tables + inline styles: Google's PDF converter ignores flex/grid and backgrounds) ---------- */

function slipPdfHtml_(s, items) {
    const e = escHtml_;
    const biz = settingsMap_();
    const sym = biz.currency_symbol;
    const m = (n) => e(money_(n, sym));
    const earnings = items.filter((i) => i.kind === "earning");
    const deductions = items.filter((i) => i.kind === "deduction");
    const monthly = payTypeOf_(s) !== "event";
    const eventDays = s.event_days || 0;
    const marked = markLines_(s);
    const span = slipSpan_(s); // null for a slip from before slips kept their days
    const days = slipDays_(s);
    const row = (label, amount, bold) =>
        "<tr><td" + (bold ? ' class="b"' : "") + ">" + e(label) + '</td><td class="n' + (bold ? " b" : "") + '">' + amount + "</td></tr>";
    const table = (title, rows, totalLabel, total) =>
        '<table class="items"><thead><tr><th>' + title + '</th><th style="text-align:right">Amount</th></tr></thead><tbody>' +
        (rows.length ? rows.join("") : '<tr><td class="muted">None</td><td></td></tr>') +
        row(totalLabel, m(total), true) + "</tbody></table>";
    const cell = (label, value) =>
        '<td style="width:25%;padding:5px 7px;border:1px solid #e7ded2;font-size:10.5px"><div class="lbl">' + e(label) + "</div>" + value + "</td>";

    return (
        '<html><head><meta charset="utf-8"><style>' +
        "body{font-family:Helvetica,Arial,sans-serif;font-size:11px;color:#2b2520;margin:0}" +
        "table{border-collapse:collapse;width:100%}td,th{vertical-align:top}" +
        ".muted{color:#8a7f75}.small{font-size:10px}.b{font-weight:bold}.n{text-align:right;white-space:nowrap}" +
        ".lbl{font-size:8.5px;letter-spacing:.6px;text-transform:uppercase;color:#8a7f75}" +
        ".items td,.items th{border:1px solid #e7ded2;padding:5px 7px;font-size:10.5px}" +
        ".items th{color:#654321;border-bottom:2px solid #654321;font-size:8.5px;font-weight:bold;letter-spacing:.4px;text-transform:uppercase;text-align:left}" +
        "</style></head><body>" +
        // letterhead
        "<table><tr>" +
        '<td style="width:52px;padding-right:10px"><img src="' + PDF_LOGO_ + '" width="52" height="52" alt=""></td>' +
        "<td>" +
        '<div style="font-size:20px;font-weight:bold;color:#654321">' + e(biz.business_name) + "</div>" +
        (biz.tagline ? '<div style="font-style:italic;color:#8a7f75">' + e(biz.tagline) + "</div>" : "") +
        (biz.address ? '<div class="small" style="margin-top:3px">' + e(biz.address) + "</div>" : "") +
        '<div class="small">' + e([biz.phone, biz.email].filter(Boolean).join(" · ")) + "</div>" +
        "</td></tr></table>" +
        '<div style="border-bottom:3px solid #f5bf03;margin:10px 0 12px"></div>' +
        // the document's name: brown bold text between two rules, the strongest the converter can render
        '<table style="margin-bottom:12px"><tr><td style="border-top:2px solid #654321;border-bottom:2px solid #654321;color:#654321;font-size:13px;font-weight:bold;letter-spacing:3px;padding:7px;text-align:center">' +
        "SALARY SLIP · " + e(monthLabel_(s.month).toUpperCase()) + "</td></tr></table>" +
        (s.status !== "final" ? '<div style="color:#c62828;font-weight:bold;font-size:14px;text-align:center;margin:-6px 0 12px">DRAFT</div>' : "") +
        "<table><tr>" +
        cell("Employee", "<b>" + e(s.employee_name) + "</b><br>Emp No. " + e(s.emp_no)) +
        cell("Role", e(s.designation) + (s.location ? "<br>" + e(s.location) : "")) +
        cell("Date of joining", e(niceDate_(s.doj))) +
        (span
            ? // the days: Number of days beside the employee, then worked / off / paid / event days under it
              cell("Number of days", e(span.days + spanNote_(span, s.month))) +
              "</tr><tr>" +
              (monthly
                  ? cell("Worked days", e(days.worked_days)) +
                    cell("Days off", e(daysOffNote_(s))) +
                    cell("Paid days", e(days.paid_days + (s.unpaid_days > 0 ? " (" + span.days + " - " + s.unpaid_days + " unpaid)" : ""))) +
                    cell("Event days", e(eventDays ? eventDays + (eventDays === 1 ? " day" : " days") : "None"))
                  : cell("Worked days", e(days.worked_days + (days.worked_days === 1 ? " event day" : " event days"))) + '<td colspan="3"></td>')
            : monthly
              ? cell("Days off", e(daysOffNote_(s)))
              : cell("Event days", e(eventDays + (eventDays === 1 ? " day" : " days")))) +
        "</tr></table>" +
        // the dates, when they were marked: "Paid off: 2nd, 24th · Unpaid off: 3rd · Event days: 5th"
        (marked.length
            ? '<table><tr><td style="padding:5px 7px;border:1px solid #e7ded2;border-top:0;font-size:10.5px"><div class="lbl">Dates</div>' +
              marked.map((l) => "<b>" + e(l[0]) + ":</b> " + e(l[1].join(", "))).join(" &nbsp;·&nbsp; ") +
              "</td></tr></table>"
            : "") +
        '<table style="margin-top:14px"><tr>' +
        '<td style="width:50%;padding-right:7px">' +
        table("Earnings", (monthly ? [row("Base salary", m(s.base_salary))] : []).concat(earnings.map((i) => row(lineLabel_(i, s, sym), m(i.amount)))), "Total earnings", r2_(s.base_salary + s.earnings_total)) +
        "</td>" +
        '<td style="width:50%;padding-left:7px">' +
        table("Deductions", deductions.map((i) => row(lineLabel_(i, s, sym), m(i.amount))), "Total deductions", s.deductions_total) +
        "</td></tr></table>" +
        '<table style="margin-top:14px"><tr>' +
        '<td style="border-top:2px solid #654321;border-bottom:2px solid #654321;padding:8px 7px;font-size:13px;font-weight:bold;color:#654321">NET SALARY</td>' +
        '<td class="n" style="border-top:2px solid #654321;border-bottom:2px solid #654321;padding:8px 7px;font-size:15px;font-weight:bold">' + m(s.net_salary) + "</td>" +
        "</tr></table>" +
        (s.net_salary >= 0 ? '<div style="margin-top:6px;font-style:italic">' + e(amountInWords_(s.net_salary, sym)) + "</div>" : "") +
        (s.notes ? '<div style="margin-top:12px"><span class="lbl">Note</span><br>' + e(s.notes) + "</div>" : "") +
        '<div class="small muted" style="margin-top:22px">Generated on ' + e(niceDate_(s.finalized_at || todayStr_())) + "." +
        (biz.slip_footer ? " " + e(biz.slip_footer) : "") + "</div>" +
        "</body></html>"
    );
}

/* ---------- email ---------- */

/**
 * Send a final slip to the employee's own address: the text in the body, the PDF attached.
 * Returns the address it went to. Throws an app error the screen can show when there is no address
 * or Google's daily limit is used up.
 */
function emailSlip_(s, ctx) {
    const emp = findBy_("Employees", "id", s.employee_id);
    const to = str_(emp && emp.email).toLowerCase();
    if (!to) fail_(s.employee_name + " has no email address. Add one on their profile.", "NO_EMAIL");
    const cc = splitEmails_(setting_("slip_email_cc")).filter((a) => a !== to);
    if (MailApp.getRemainingDailyQuota() < 1 + cc.length) fail_("Google's daily email limit has been reached. Try again tomorrow.", "QUOTA");

    // the attachment is the filed PDF; made now if it is missing or was removed from Drive
    let file = null;
    try {
        if (s.pdf_url) file = DriveApp.getFileById(pdfFileId_(s.pdf_url));
        if (file && file.isTrashed()) file = null;
    } catch (e) {
        file = null;
    }
    if (!file) file = DriveApp.getFileById(pdfFileId_(saveSlipPdf_(s)));

    const biz = setting_("business_name");
    const month = monthLabel_(s.month);
    const text = slipText_(s, itemsOf_(s.id));
    const first = str_(s.employee_name).split(/\s+/)[0];
    const mail = {
        to,
        name: biz,
        subject: "Salary slip for " + month + " — " + biz,
        body: "Hi " + first + ",\n\nHere is your salary slip for " + month + ". A PDF copy is attached.\n\n" + text + "\n\n— " + biz,
        htmlBody:
            '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;background:#FAF7F2">' +
            '<div style="background:#fff;border-radius:12px;padding:24px;border-top:5px solid #F5BF03">' +
            '<h2 style="margin:0 0 8px;color:#654321;font-family:Georgia,serif">' + escHtml_(biz) + "</h2>" +
            '<p style="color:#403B37">Hi ' + escHtml_(first) + ", here is your salary slip for <b>" + escHtml_(month) + "</b>. A PDF copy is attached.</p>" +
            '<pre style="font-family:Consolas,Menlo,monospace;font-size:13px;line-height:1.45;background:#FAF7F2;border-radius:8px;padding:14px;color:#1A1A1A;white-space:pre-wrap">' +
            escHtml_(text) + "</pre>" +
            "</div></div>",
        attachments: [file.getBlob()],
    };
    if (cc.length) mail.cc = cc.join(",");
    MailApp.sendEmail(mail);

    s.emailed_at = nowStr_();
    s.emailed_to = to;
    setCell_("Salary_Slips", s, "emailed_at");
    setCell_("Salary_Slips", s, "emailed_to");
    log_(ctx, "EMAIL", "Salary_Slips", s.id, s.employee_name + " — " + month + " → " + to);
    return to;
}
