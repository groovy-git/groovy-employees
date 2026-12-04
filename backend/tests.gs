/** Self-tests for the pure salary logic. Run "Run self-tests" from the Groovy Employees menu. */

function runTests() {
    const results = [];
    const eq = (name, got, want) => {
        const ok = JSON.stringify(got) === JSON.stringify(want);
        results.push((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " — got " + JSON.stringify(got) + ", want " + JSON.stringify(want)));
    };
    const throws = (name, fn) => {
        try {
            fn();
            results.push("FAIL " + name + " — expected an error");
        } catch (e) {
            results.push("PASS " + name);
        }
    };
    // the roster: one date
    eq("roster: full day", cleanDay_("F1"), "F1");
    eq("roster: morning before evening", cleanDay_("E2,M1"), "M1,E2");
    eq("roster: both halves at one kiosk are the full day", cleanDay_("M3,E3"), "F3");
    eq("roster: off", cleanDay_(" O "), "O");
    eq("roster: cleared", cleanDay_(null), "");
    eq("roster: nonsense", ["X1", "F", "F1,M1", "M1,M2", "O,F1", "M1,E1,E2", "F0", "F1,", "{}"].map(cleanDay_), [null, null, null, null, null, null, null, null, null]);
    eq("roster: an event", ["V", "M1,V", "E2,V", "F1,V"].map(cleanDay_), ["V", "M1,V", "E2,V", "F1,V"]);
    eq("roster: a named event", ["V7", "M1,V7", "E2,V12", "F1,V3"].map(cleanDay_), ["V7", "M1,V7", "E2,V12", "F1,V3"]);
    eq("roster: no event on a split day, on an off, twice or first", ["M1,E2,V", "M1,E1,V", "O,V", "V,V", "V,M1", "V,F1", "V0", "V07", ",V", "F1,V,V", "M1,E2,V7", "O,V7", "V7,V8", "V-1"].map(cleanDay_), [null, null, null, null, null, null, null, null, null, null, null, null, null, null]);
    eq("roster: what is a day off", ["F1", "M1,E2", "M1", "E1", "O", "", undefined, "V", "M1,V", "E2,V", "F1,V"].map(dayOff_), [0, 0, 0.5, 0.5, 1, 0, 0, 1, 0.5, 0.5, 0]);
    eq("roster: which event never changes a day off", ["V7", "M1,V7", "F1,V7"].map(dayOff_), [1, 0.5, 0]);
    eq("roster: the event a date is at", ["V7", "M1,V12", "V", "F1", "O"].map((v) => parseDay_(v).eventId), [7, 12, 0, 0, 0]);
    eq("roster: an event's name taken off, or put on", [unnamed_("V7"), unnamed_("M1,V12"), unnamed_("F1"), withEvent_("M1,V", 7), withEvent_("V3", 9), withEvent_("V3", 0)], ["V", "M1,V", "F1", "M1,V7", "V9", "V"]);
    eq("marks: two parts", ["paid", "unpaid+event", "event", "event+paid", "paid+paid", "paid+event+event", "", "paid_half+event", "+event"].map((m) => { const x = markParts_(m); return x ? x.off + (x.event ? "&" : "") : null; }), ["paid", "unpaid&", "&", null, null, null, null, "paid_half&", null]);
    eq("marks: counted in both", countsFromMarks_({ 1: "paid+event", 2: "unpaid_half+event", 3: "event", 4: "unpaid" }), { paid_off: 1, paid_half: 0, unpaid_off: 1, unpaid_half: 1, event: 3, off: 3 });
    eq("marks: per event day, only the event is left", cleanMarks_({ 1: "paid+event", 2: "unpaid", 3: "event", 4: "junk+event" }, "2026-09", "event"), { 1: "event", 3: "event" });

    // the roster as a slip's marks: whole offs use the paid ones first, then the half shifts
    const wk = { from: 1, to: 5 };
    eq("marks: within the paid offs", rosterMarks_({ 1: "O", 2: "F1", 3: "M1", 4: "F1", 5: "F1" }, wk, 2), { marks: { 1: "paid", 3: "paid_half" }, off: 1, half: 1, event: 0, onTop: [], blank: 0 });
    eq("marks: beyond them", rosterMarks_({ 1: "O", 2: "O", 3: "E1", 4: "F1", 5: "F1" }, wk, 1), { marks: { 1: "paid", 2: "unpaid", 3: "unpaid_half" }, off: 2, half: 1, event: 0, onTop: [], blank: 0 });
    eq("marks: the off is paid before an earlier half shift", rosterMarks_({ 1: "M1", 2: "O", 3: "M1", 4: "F1", 5: "F1" }, wk, 1), { marks: { 1: "unpaid_half", 2: "paid", 3: "unpaid_half" }, off: 1, half: 2, event: 0, onTop: [], blank: 0 });
    eq("marks: half a paid off goes to a half shift", rosterMarks_({ 1: "M1", 2: "O", 3: "M1", 4: "O", 5: "F1" }, wk, 1.5), { marks: { 1: "paid_half", 2: "paid", 3: "unpaid_half", 4: "unpaid" }, off: 2, half: 2, event: 0, onTop: [], blank: 0 });
    eq("marks: no paid offs", rosterMarks_({ 1: "O", 2: "M1", 3: "F1", 4: "F1", 5: "F1" }, wk, 0), { marks: { 1: "unpaid", 2: "unpaid_half" }, off: 1, half: 1, event: 0, onTop: [], blank: 0 });
    eq("marks: blank dates are counted", rosterMarks_({ 1: "O" }, wk, 2), { marks: { 1: "paid" }, off: 1, half: 0, event: 0, onTop: [], blank: 4 });
    eq("marks: only the days employed", rosterMarks_({ 1: "O", 4: "O", 5: "F1" }, { from: 4, to: 5 }, 2), { marks: { 4: "paid" }, off: 1, half: 0, event: 0, onTop: [], blank: 0 });
    eq("marks: a roster off that the slip has as an event is both", rosterMarks_({ 1: "O", 2: "O", 3: "F1", 4: "F1", 5: "F1" }, wk, 1, { 1: "event" }), { marks: { 1: "unpaid+event", 2: "paid" }, off: 1, half: 0, event: 1, onTop: [], blank: 0 });
    eq("marks: an event on a full day is as well as it", rosterMarks_({ 1: "F1", 2: "O", 3: "F1", 4: "F1", 5: "F1" }, wk, 1, { 1: "event" }), { marks: { 1: "event", 2: "paid" }, off: 1, half: 0, event: 1, onTop: [1], blank: 0 });
    eq("marks: events on the roster", rosterMarks_({ 1: "V", 2: "O", 3: "M1,V", 4: "M1", 5: "F1" }, wk, 2), { marks: { 1: "paid+event", 2: "paid", 3: "unpaid_half+event", 4: "unpaid_half" }, off: 1, half: 1, event: 2, onTop: [], blank: 0 });
    eq("marks: a full day and an event on the roster takes no off", rosterMarks_({ 1: "F1,V", 2: "O", 3: "F1", 4: "F1", 5: "F1" }, wk, 1), { marks: { 1: "event", 2: "paid" }, off: 1, half: 0, event: 1, onTop: [1], blank: 0 });
    eq("marks: offs, then events, then half days", rosterMarks_({ 1: "M1,V", 2: "V", 3: "M1", 4: "O", 5: "V" }, wk, 2.5), { marks: { 1: "unpaid_half+event", 2: "paid+event", 3: "paid_half", 4: "paid", 5: "unpaid+event" }, off: 1, half: 1, event: 3, onTop: [], blank: 0 });
    // whatever the roster, the slip's own rules accept it
    // and the pay is what it must be: the base, less a day's salary for each day away beyond the paid offs
    // (or plus it, for each paid off not taken), plus the rate for each event — worked out here by itself
    let odd = 0;
    let wrong = 0;
    for (let n = 0; n < 3125; n++) {
        const days = {};
        let away = 0;
        let events = 0;
        for (let d = 1, x = n; d <= 5; d++, x = Math.floor(x / 5)) {
            days[d] = ["F1", "M1", "O", "V", "E1,V"][x % 5];
            away += [0, 0.5, 1, 1, 0.5][x % 5];
            events += [0, 0, 0, 1, 1][x % 5];
        }
        [0, 0.5, 1, 1.5, 2, 3].forEach((h) => {
            try {
                const k = countsFromMarks_(rosterMarks_(days, wk, h).marks);
                checkOff_(k, h);
                if (k.event !== events) wrong++;
                if (computeSlip_(15000, 30, h, k, [], {}, { type: "monthly", days: k.event, rate: 800 }).net_salary !== 15000 - 500 * (away - h) + 800 * events) wrong++;
            } catch (e) {
                odd++;
            }
        });
    }
    eq("marks: 18,750 rosters all keep to the slip's rules", odd, 0);
    eq("marks: and every one pays what it must", wrong, 0);

    const line = (c, category) => c.items.filter((i) => i.category === category)[0] || null;

    // ₹15,000 a month, ÷ 30 = ₹500 a day, one paid holiday
    let c = computeSlip_(15000, 30, 1, 1, [], {});
    eq("holiday taken: no lines", c.items.length, 0);
    eq("holiday taken: net is the base", c.net_salary, 15000);

    c = computeSlip_(15000, 30, 1, 3, [], {});
    eq("3 days off: 2 unpaid", c.unpaid_days, 2);
    eq("3 days off: leave deducted", line(c, "Unpaid leave").amount, 1000);
    eq("3 days off: net", c.net_salary, 14000);

    c = computeSlip_(15000, 30, 1, 0, [], {});
    eq("no day off: holiday paid extra", line(c, "Holiday not taken").amount, 500);
    eq("no day off: no leave line", line(c, "Unpaid leave"), null);
    eq("no day off: net", c.net_salary, 15500);

    c = computeSlip_(15000, 30, 1, 1.5, [], {});
    eq("half day beyond the holiday", [c.unpaid_days, line(c, "Unpaid leave").amount], [0.5, 250]);
    c = computeSlip_(15000, 30, 1, 0.5, [], {});
    eq("half the holiday not taken", [c.unused_days, line(c, "Holiday not taken").amount], [0.5, 250]);

    // one day's salary is rounded to the rupee only on the line, not before multiplying
    c = computeSlip_(16000, 30, 1, 3, [], {});
    eq("leave rounds to the rupee", line(c, "Unpaid leave").amount, 1067);

    // the slip in the plan: base + overtime + commission − leave − advance
    c = computeSlip_(15000, 30, 1, 3, [
        { kind: "earning", category: "Overtime", label: "Overtime (6 hrs)", qty: 0, amount: 1200 },
        { kind: "earning", category: "Commission", label: "Commission", qty: 0, amount: 850 },
        { kind: "deduction", category: "Advance", label: "Advance", qty: 0, amount: 2000 },
    ], {});
    eq("earnings total", c.earnings_total, 2050);
    eq("deductions total", c.deductions_total, 3000);
    eq("net = base + earnings − deductions", c.net_salary, 14050);
    eq("leave line comes first among deductions", c.items.filter((i) => i.kind === "deduction")[0].category, "Unpaid leave");

    // an amount typed over the worked-out one
    c = computeSlip_(15000, 30, 1, 3, [], { leave_amount: 800 });
    eq("leave amount typed over", [line(c, "Unpaid leave").amount, c.net_salary], [800, 14200]);
    c = computeSlip_(15000, 30, 1, 3, [], { leave_amount: "" });
    eq("blank override means worked out", line(c, "Unpaid leave").amount, 1000);
    c = computeSlip_(15000, 30, 0, 2, [], {});
    eq("no paid holiday: every day off unpaid", [c.unpaid_days, c.net_salary], [2, 14000]);

    throws("negative days off rejected", () => computeSlip_(15000, 30, 1, -1, [], {}));
    throws("quarter days rejected", () => computeSlip_(15000, 30, 1, 1.25, [], {}));
    throws("negative override rejected", () => computeSlip_(15000, 30, 1, 3, [], { leave_amount: -5 }));
    throws("line without an amount rejected", () => cleanItems_([{ kind: "earning", category: "Bonus", label: "Bonus", amount: 0 }]));
    eq("days-off lines are never taken from the app", cleanItems_([{ kind: "deduction", category: "Unpaid leave", label: "x", amount: 50 }]).length, 0);

    // event pay: days worked × a daily rate, for anyone
    c = computeSlip_(0, 30, 1, 1, [], {}, { type: "event", days: 5, rate: 800 });
    eq("event: 5 days × 800", [line(c, "Event pay").amount, line(c, "Event pay").qty, c.net_salary], [4000, 5, 4000]);
    eq("event: no base, whatever was sent", computeSlip_(15000, 30, 1, 1, [], {}, { type: "event", days: 5, rate: 800 }).base_salary, 0);
    eq("event: no days off, so no holiday or leave lines", [c.days_off, c.unpaid_days, c.unused_days, c.items.length], [0, 0, 0, 1]);
    c = computeSlip_(0, 30, 1, 0, [], {}, { type: "event", days: 5, rate: 800 });
    eq("event: a holiday 'not taken' pays nothing extra", [line(c, "Holiday not taken"), c.net_salary], [null, 4000]);
    c = computeSlip_(0, 30, 1, 1, [], {}, { type: "event", days: 2.5, rate: 900 });
    eq("event: half days", line(c, "Event pay").amount, 2250);
    c = computeSlip_(0, 30, 1, 1, [], {}, { type: "event", days: 0, rate: 800 });
    eq("event: no days, nothing to pay", [c.items.length, c.net_salary], [0, 0]);
    c = computeSlip_(0, 30, 1, 1, [], { event_amount: 3500 }, { type: "event", days: 5, rate: 800 });
    eq("event: amount typed over", [line(c, "Event pay").amount, c.event_auto, c.net_salary], [3500, 4000, 3500]);
    c = computeSlip_(0, 30, 1, 1, [
        { kind: "earning", category: "Allowance", label: "Travel", qty: 0, amount: 300 },
        { kind: "deduction", category: "Advance", label: "Advance", qty: 0, amount: 1000 },
    ], {}, { type: "event", days: 5, rate: 800 });
    eq("event: other lines still count", [c.earnings_total, c.deductions_total, c.net_salary], [4300, 1000, 3300]);
    eq("event pay is the first earning", c.items[0].category, "Event pay");
    // someone on a base who also worked two event days, and took three days off
    c = computeSlip_(18000, 30, 1, 3, [], {}, { type: "monthly", days: 2, rate: 800 });
    eq("monthly + event days", [c.base_salary, line(c, "Event pay").amount, line(c, "Unpaid leave").amount, c.net_salary], [18000, 1600, 1200, 18400]);
    c = computeSlip_(15000, 30, 1, 3, [], {});
    eq("no event argument: as before", [c.event_days, c.pay_type, c.net_salary], [0, "monthly", 14000]);
    throws("event days above 31 rejected", () => computeSlip_(0, 30, 1, 1, [], {}, { type: "event", days: 40, rate: 800 }));
    throws("quarter event days rejected", () => computeSlip_(0, 30, 1, 1, [], {}, { type: "event", days: 1.25, rate: 800 }));
    throws("event days without a rate rejected", () => computeSlip_(0, 30, 1, 1, [], {}, { type: "event", days: 3, rate: 0 }));
    eq("event pay is never taken from the app", cleanItems_([{ kind: "earning", category: "Event pay", label: "x", amount: 99999 }]).length, 0);
    eq("event line label", lineLabel_({ auto: 1, category: "Event pay", label: "Event pay", qty: 5, amount: 4000 }, { event_rate: 800 }, "₹"), "Event pay (5 days × ₹800)");
    eq("event line label, one day", lineLabel_({ auto: 1, category: "Event pay", label: "Event pay", qty: 1, amount: 800 }, { event_rate: 800 }, "₹"), "Event pay (1 day × ₹800)");
    eq("event line label, amount typed over", lineLabel_({ auto: 1, category: "Event pay", label: "Event pay", qty: 5, amount: 3500 }, { event_rate: 800 }, "₹"), "Event pay (5 days)");
    eq("pay type of an old row", [payTypeOf_({ pay_type: "" }), payTypeOf_({}), payTypeOf_({ pay_type: "event" })], ["monthly", "monthly", "event"]);

    // days off by kind: { paid_off, paid_half, unpaid_off, unpaid_half }
    const off = (po, ph, uo, uh) => ({ paid_off: po, paid_half: ph, unpaid_off: uo, unpaid_half: uh });
    c = computeSlip_(15000, 30, 1, off(1, 0, 2, 0), [], {});
    eq("1 paid + 2 unpaid", [c.days_off, c.unpaid_days, line(c, "Unpaid leave").amount, line(c, "Holiday not taken"), c.net_salary], [3, 2, 1000, null, 14000]);
    c = computeSlip_(15000, 30, 1, off(0, 2, 0, 0), [], {});
    eq("2 paid half days use up 1 paid holiday", [c.days_off, c.items.length, c.net_salary], [1, 0, 15000]);
    c = computeSlip_(15000, 30, 2, off(2, 0, 0, 1), [], {});
    eq("2 paid + an unpaid half day", [c.days_off, c.unpaid_days, c.unused_days, line(c, "Unpaid leave").amount], [2.5, 0.5, 0, 250]);
    c = computeSlip_(15000, 30, 1, off(0, 1, 1, 0), [], {});
    eq("half a holiday left beside a whole unpaid day", [c.unpaid_days, c.unused_days, c.net_salary], [1, 0.5, 14750]);
    eq("as much as 1.5 days off always came to", c.net_salary, computeSlip_(15000, 30, 1, 1.5, [], {}).net_salary);
    eq("the total is split, paid first", [computeSlip_(15000, 30, 1, 2.5, [], {})].map((x) => [x.paid_off, x.paid_half, x.unpaid_off, x.unpaid_half])[0], [1, 0, 1, 1]);
    throws("paid over the paid holidays", () => computeSlip_(15000, 30, 1, off(2, 0, 0, 0), [], {}));
    throws("paid half days over the paid holidays", () => computeSlip_(15000, 30, 1, off(1, 1, 0, 0), [], {}));
    throws("unpaid while a paid holiday is left", () => computeSlip_(15000, 30, 1, off(0, 0, 1, 0), [], {}));
    throws("unpaid half day while half a holiday is left", () => computeSlip_(15000, 30, 1, off(0, 1, 0, 1), [], {}));
    throws("counts are whole numbers", () => computeSlip_(15000, 30, 1, off(1, 0, 1.5, 0), [], {}));
    eq("event pay: no days off whatever is sent", computeSlip_(0, 30, 1, off(1, 0, 3, 0), [], {}, { type: "event", days: 2, rate: 800 }).days_off, 0);
    eq("ordinals", [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal_), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "31st"]);
    eq("marks outside the month dropped", cleanMarks_({ 0: "paid", 29: "paid", 30: "unpaid", 2: "nap", 3: "event" }, "2026-02", "monthly"), { 3: "event" });
    eq("only event days for someone paid per event day", cleanMarks_({ 2: "paid", 5: "event" }, "2026-09", "event"), { 5: "event" });

    // money and words
    eq("money", money_(1234567, "₹"), "₹12,34,567");
    eq("money with paise", money_(1250.5, "₹"), "₹1,250.50");
    eq("money small", money_(850, "₹"), "₹850");
    eq("words", amountInWords_(14050, "₹"), "Rupees Fourteen Thousand Fifty only");
    eq("words hundreds", amountInWords_(13896, "₹"), "Rupees Thirteen Thousand Eight Hundred Ninety-Six only");
    eq("words lakh", amountInWords_(112400, "₹"), "Rupees One Lakh Twelve Thousand Four Hundred only");
    eq("words crore", inWords_(12345678), "One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight");
    eq("words paise", amountInWords_(500.5, "₹"), "Rupees Five Hundred and Fifty Paise only");
    eq("words zero", amountInWords_(0, "₹"), "Rupees Zero only");

    // months, folders, file names
    eq("month label", monthLabel_("2026-09"), "September 2026");
    eq("last month", lastMonth_("2026-10-01"), "2026-09");
    eq("last month across the year", lastMonth_("2027-01-15"), "2026-12");
    eq("fy folder september", fyFolderName_("2026-09"), "FY 2026-27");
    eq("fy folder march", fyFolderName_("2027-03"), "FY 2026-27");
    eq("fy folder april", fyFolderName_("2027-04"), "FY 2027-28");
    eq("slip file name", slipFileName_({ emp_no: 3, employee_name: "Asha Khan", month: "2026-09" }), "3-Asha-2026-09.pdf");
    eq("slip file name is cleaned", slipFileName_({ emp_no: 12, employee_name: "D'Souza, Maria", month: "2026-12" }), "12-DSouza-2026-12.pdf");

    // who is on a month's payroll
    eq("joined that month", eligibleFor_({ doj: "2026-09-20", status: "active" }, "2026-09"), true);
    eq("not yet joined", eligibleFor_({ doj: "2026-10-01", status: "active" }, "2026-09"), false);
    eq("left that month", eligibleFor_({ doj: "2024-01-01", status: "left", dol: "2026-09-10" }, "2026-09"), true);
    eq("left before", eligibleFor_({ doj: "2024-01-01", status: "left", dol: "2026-08-31" }, "2026-09"), false);

    // dates
    eq("valid date", [validDate_("2024-02-29"), validDate_("2026-02-29"), validDate_("2026-13-01"), validDate_("12/01/2026")], [true, false, false, false]);
    eq("next birthday this year", nextOccurrence_("1996-10-11", "2026-10-02"), "2026-10-11");
    eq("next birthday next year", nextOccurrence_("1996-01-05", "2026-10-02"), "2027-01-05");
    eq("29 Feb in a common year", nextOccurrence_("1996-02-29", "2027-01-10"), "2027-02-28");
    eq("days between", daysBetween_("2026-10-02", "2026-10-11"), 9);
    eq("IST date", fmtDate_(new Date("2026-09-17T19:00:00Z")), "2026-09-18"); // 00:30 IST next day

    const failed = results.filter((r) => r.indexOf("FAIL") === 0).length;
    const msg = (failed ? failed + " FAILED" : "All " + results.length + " tests passed") + "\n\n" + results.join("\n");
    console.log(msg);
    alert_(msg);
    return msg;
}
