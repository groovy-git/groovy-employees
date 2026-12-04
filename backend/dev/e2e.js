/**
 * End-to-end backend scenarios against the in-memory Apps Script mock.
 * Run: node backend/dev/e2e.js
 */
const vm = require("vm");
const { createEnv } = require("./mock-gas");

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
    if (cond) passed++;
    else {
        failed++;
        console.log("FAIL:", name, extra !== undefined ? JSON.stringify(extra) : "");
    }
}
function ok(res, name) {
    check(name + " → " + (res.message || ""), res.success, res);
    return res.data;
}
const refused = (res, name, re) => check(name, !res.success && (!re || re.test(res.message)), res);
// where a Drive item sits, e.g. "My Drive/GBG/Groovy Employees/Salary_Slips/FY 2026-27/09/3-Asha-2026-09.pdf"
const pathOf = (item) => {
    const parts = [];
    for (let x = item; x; x = x.parent) parts.unshift(x.name);
    return parts.join("/");
};

/* ================= the Drive folder: beside Groovy Kiosk ================= */
{
    // no Groovy Kiosk folder at all → My Drive, and the message says so
    const env = createEnv();
    env.ctx.setupSheets();
    const msg = env.alerts.pop();
    check("no kiosk folder: home is in My Drive", pathOf(env.drive.sheetFile) === "My Drive/Groovy Employees/Groovy Employees Data", pathOf(env.drive.sheetFile));
    check("no kiosk folder: message says so", /No Groovy Kiosk folder was found/.test(msg), msg);
}
{
    // two Groovy Kiosk folders → never guesses between them
    const env = createEnv();
    env.drive.make("folder", "Groovy Kiosk", env.drive.make("folder", "A", env.drive.root));
    env.drive.make("folder", "Groovy Kiosk", env.drive.make("folder", "B", env.drive.root));
    env.ctx.setupSheets();
    const msg = env.alerts.pop();
    check("two kiosk folders: home is in My Drive", pathOf(env.drive.sheetFile) === "My Drive/Groovy Employees/Groovy Employees Data", pathOf(env.drive.sheetFile));
    check("two kiosk folders: message says so", /There are 2 folders called Groovy Kiosk/.test(msg), msg);
}
{
    // a Groovy Kiosk folder in the bin, and a backup's copy of one, are not the real one
    const env = createEnv();
    const gbg = env.drive.make("folder", "GBG", env.drive.root);
    env.drive.make("folder", "Groovy Kiosk", gbg);
    env.drive.make("folder", "Groovy Kiosk", env.drive.root).setTrashed(true);
    env.drive.make("folder", "Groovy Kiosk", env.drive.make("folder", "Back_up", env.drive.root));
    env.ctx.setupSheets();
    env.alerts.pop();
    check("binned and backed-up kiosk folders ignored", pathOf(env.drive.sheetFile) === "My Drive/GBG/Groovy Employees/Groovy Employees Data", pathOf(env.drive.sheetFile));
}
{
    // the sheet already sits in a folder of the right name → nothing moves
    const env = createEnv();
    const mine = env.drive.make("folder", "Groovy Employees", env.drive.make("folder", "Elsewhere", env.drive.root));
    env.drive.sheetFile.moveTo(mine);
    env.drive.make("folder", "Groovy Kiosk", env.drive.root);
    env.ctx.setupSheets();
    const msg = env.alerts.pop();
    check("already in place: not moved", pathOf(env.drive.sheetFile) === "My Drive/Elsewhere/Groovy Employees/Groovy Employees Data", pathOf(env.drive.sheetFile));
    check("already in place: message says so", /already in place/.test(msg), msg);
}

/* ================= the main run ================= */
const env = createEnv();
const { ctx, call } = env;
const run = (code) => vm.runInContext(code, ctx);

const gbg = env.drive.make("folder", "GBG", env.drive.root);
env.drive.make("folder", "Groovy Kiosk", gbg);

// ---- setup + self tests ----
ctx.setupSheets();
const setupMsg = env.alerts.pop();
const pwd = /Password: (\S+)/.exec(setupMsg)[1];
check("setup created the admin", !!pwd, setupMsg);
check("setup made the folder beside Groovy Kiosk", pathOf(env.drive.sheetFile) === "My Drive/GBG/Groovy Employees/Groovy Employees Data", pathOf(env.drive.sheetFile));
check("setup says where the folder went", /created beside Groovy Kiosk, and this sheet was moved into it/.test(setupMsg), setupMsg);
check("setup: folder is private", /Folder access: only you/.test(setupMsg), setupMsg);
check("setup created every tab", ["Users", "Sessions", "Settings", "Employees", "Salary_Slips", "Slip_Items", "Kiosks", "Roster", "Activity_Logs"].every((n) => env.ss.getSheetByName(n)));
check("setup: monthly backup + nightly maintenance timers", env.triggers.map((t) => t.fn).sort().join() === "monthlyBackup,nightlyMaintenance", env.triggers.map((t) => t.fn));
ctx.setupSheets(); // safe to repeat
const again = env.alerts.pop();
check("setup rerun: nothing new", /already existed/.test(again) && /already in place/.test(again) && !/Password/.test(again), again);
check("setup rerun: no second folder", [...env.drive.items.values()].filter((x) => x.kind === "folder" && x.name === "Groovy Employees").length === 1);
check("setup rerun: no second timer", env.triggers.length === 2);

// the folder inherits sharing from the one above it — Setup must say who can see the salaries
gbg.sharedWith = ["manager@shop.in"];
ctx.setupSheets();
check("setup warns when the folder is shared", /⚠ Folder access.*manager@shop\.in/.test(env.alerts.pop()));
gbg.sharedWith = [];
gbg.access = "anyone";
ctx.setupSheets();
check("setup warns when anyone with the link can open it", /anyone who has the link/.test(env.alerts.pop()));
gbg.access = "private";

const testMsg = ctx.runTests();
check("unit tests", /All \d+ tests passed/.test(testMsg), testMsg);

// ---- auth ----
check("no token rejected", call("listEmployees", {}).code === "AUTH_EXPIRED");
check("bad token rejected", call("listEmployees", {}, "x".repeat(64)).code === "AUTH_EXPIRED");
check("unknown action", call("dropEverything", {}).code === "BAD_ACTION");
refused(call("login", { email: "owner@groovy.test", password: "nope" }), "bad password");
const login = ok(call("login", { email: "OWNER@groovy.test", password: pwd }), "admin login");
const T = login.token;
check("admin role", login.user.role === "owner");
const boot = ok(call("bootstrap", {}, T), "bootstrap");
check("company name", boot.settings.business_name === "Groovy Business Group", boot.settings);
check("defaults: 30 days, 1 paid holiday, rupees", boot.settings.salary_days === "30" && boot.settings.paid_holidays === "1" && boot.settings.currency_symbol === "₹", boot.settings);

// a second admin, password change, deactivation
refused(call("saveUser", { name: "Sana", email: "sana@gbg.in", password: "secret1" }, T), "a login without a role is refused, never made an admin", /Choose Admin, Manager or Salesperson/);
refused(call("saveUser", { name: "Sana", email: "sana@gbg.in", password: "secret1", role: "boss" }, T), "unknown role refused", /Choose Admin, Manager or Salesperson/);
ok(call("saveUser", { name: "Sana", email: "sana@gbg.in", password: "secret1", role: "owner" }, T), "add admin");
refused(call("saveUser", { name: "Dup", email: "sana@gbg.in", password: "secret1", role: "owner" }, T), "duplicate login email", /already in use/);
refused(call("saveUser", { name: "Short", email: "short@gbg.in", password: "123", role: "owner" }, T), "short password", /at least 6/);
const T2 = ok(call("login", { email: "sana@gbg.in", password: "secret1" }), "second admin login").token;
const sana = ok(call("listUsers", {}, T), "list admins").find((u) => u.email === "sana@gbg.in");
refused(call("toggleUser", { id: login.user.id }, T), "cannot deactivate yourself", /yourself/);
ok(call("toggleUser", { id: sana.id }, T), "deactivate second admin");
check("deactivated admin is logged out", call("listEmployees", {}, T2).code === "AUTH_EXPIRED");
refused(call("login", { email: "sana@gbg.in", password: "secret1" }), "deactivated admin cannot log in", /inactive/);
ok(call("toggleUser", { id: sana.id }, T), "reactivate second admin");

// forgot password: same answer for a real and an unknown address; the code works once
const before = env.mails.length;
const f1 = call("forgotPassword", { email: "sana@gbg.in" });
const f2 = call("forgotPassword", { email: "nobody@gbg.in" });
check("forgot password answers alike", f1.success && f2.success && f1.message === f2.message, [f1, f2]);
check("only the real address gets a code", env.mails.length === before + 1 && env.mails[before].to === "sana@gbg.in");
const otp = /code is: (\d{6})/.exec(env.mails[before].body)[1];
refused(call("resetPassword", { email: "sana@gbg.in", otp: "000000", password: "newpass1" }), "wrong reset code");
ok(call("resetPassword", { email: "sana@gbg.in", otp, password: "newpass1" }), "reset password");
ok(call("login", { email: "sana@gbg.in", password: "newpass1" }), "login with the new password");

// ---- employees ----
const emp = (o) => Object.assign({ designation: "Salesperson Kiosk", doj: "2024-01-12", base_salary: 15000 }, o);
const asha = ok(call("saveEmployee", emp({ emp_no: 3, name: "Asha Khan", email: "Asha@Example.com", phone: "09876543210", dob: "1998-11-03", location: "Kondhwa" }), T), "add Asha");
check("employee saved as typed", asha.emp_no === 3 && asha.email === "asha@example.com" && asha.phone === "09876543210" && asha.status === "active", asha);
refused(call("saveEmployee", emp({ emp_no: 3, name: "Someone Else" }), T), "duplicate employee number", /already belongs to Asha Khan/);
refused(call("saveEmployee", emp({ emp_no: 0, name: "Zero" }), T), "employee number must be 1 or more", /whole number/);
refused(call("saveEmployee", emp({ emp_no: 2.5, name: "Half" }), T), "employee number must be whole", /whole number/);
refused(call("saveEmployee", emp({ emp_no: 9, name: "" }), T), "name required", /Name/);
refused(call("saveEmployee", emp({ emp_no: 9, name: "No Role", designation: "" }), T), "role required", /Choose a role/);
refused(call("saveEmployee", emp({ emp_no: 9, name: "No Pay", base_salary: 0 }), T), "base salary required", /base salary/);
refused(call("saveEmployee", emp({ emp_no: 9, name: "Bad Date", doj: "12/01/2024" }), T), "joining date required", /date of joining/);
refused(call("saveEmployee", emp({ emp_no: 9, name: "Bad Mail", email: "not-an-email" }), T), "email checked", /Email/);
refused(call("saveEmployee", emp({ emp_no: 9, name: "Baby", dob: "2024-06-01" }), T), "born after joining", /before the date of joining/);

// ---- roles: a list in Settings, and an employee's role must come from it ----
const ROLES = ["Chief Executive Officer", "Director – Strategic Alliances", "Director – Business Development", "Store Manager", "Salesperson Kiosk", "Salesperson Event", "Logistics Executive"];
check("the seven roles are there from the start", boot.settings.roles === ROLES.join("\n"), boot.settings.roles);
refused(call("saveEmployee", emp({ emp_no: 30, name: "Role Tester", designation: "Astronaut" }), T), "a role not on the list is refused", /not one of the roles/);
let tester = ok(call("saveEmployee", emp({ emp_no: 30, name: "Role Tester", designation: "director – business development" }), T), "role typed in small letters");
check("role stored as the list spells it", tester.designation === "Director – Business Development", tester.designation);
// an admin adds a role; the list is tidied on the way in
ok(call("saveSettings", { settings: { roles: ROLES.join("\n") + "\n\n  Accountant \r\naccountant\n Sales   Lead \n" } }, T), "add roles in Settings");
check("role list cleaned: blank lines, repeats, stray spaces", ok(call("getSettings", {}, T), "settings").roles === ROLES.concat(["Accountant", "Sales Lead"]).join("\n"));
tester = ok(call("saveEmployee", Object.assign({}, tester, { designation: "Accountant" }), T), "the new role can be given");
refused(call("saveSettings", { settings: { roles: " \n \n" } }, T), "an empty role list is refused", /at least one role/);
// the role is taken off the list again: whoever holds it keeps it, nobody new can be given it
ok(call("saveSettings", { settings: { roles: ROLES.join("\n") } }, T), "remove the added roles");
tester = ok(call("saveEmployee", Object.assign({}, tester, { phone: "9000000001" }), T), "edit someone whose role left the list");
check("their role is kept", tester.designation === "Accountant" && tester.phone === "9000000001", tester);
refused(call("saveEmployee", emp({ emp_no: 31, name: "Second Accountant", designation: "Accountant" }), T), "a removed role cannot be given to someone new", /not one of the roles/);
refused(call("saveEmployee", Object.assign({}, tester, { designation: "Astronaut" }), T), "nor can they move to another role that isn't listed", /not one of the roles/);
ok(call("deleteEmployee", { id: tester.id }, T), "delete the role tester");

const imran = ok(
    call("saveEmployee", emp({
        emp_no: 1, name: "Imran Shaikh", designation: "Store Manager", base_salary: 32000, doj: "2021-04-01", email: "imran@example.com",
        recurring: [
            { kind: "earning", category: "Allowance", label: "Travel allowance", amount: 1500 },
            { kind: "deduction", category: "Advance", label: "Advance repayment", amount: 1000 },
            { kind: "earning", category: "Allowance", label: "", amount: "" }, // a half-filled row is dropped, not an error
            { kind: "deduction", category: "Unpaid leave", label: "sneaky", amount: 50 }, // the app's own line can't be recurring
        ],
    }), T),
    "add Imran with recurring lines",
);
check("recurring lines cleaned", imran.recurring.length === 2, imran.recurring);
const noMail = ok(call("saveEmployee", emp({ emp_no: 5, name: "Rahul Patil", base_salary: 16000 }), T), "add Rahul (no email)");
const newbie = ok(call("saveEmployee", emp({ emp_no: 7, name: "Zoya Shaikh", doj: "2026-09-10" }), T), "add Zoya (joined Sep 2026)");
const gone = ok(call("saveEmployee", emp({ emp_no: 8, name: "Old Hand", doj: "2020-01-01" }), T), "add Old Hand");
refused(call("setEmployeeStatus", { id: gone.id, status: "left", dol: "2019-01-01" }, T), "leaving before joining", /before the date of joining/);
ok(call("setEmployeeStatus", { id: gone.id, status: "left", dol: "2026-03-20" }, T), "mark Old Hand as left");

// a salary change is logged with both figures
ok(call("saveEmployee", Object.assign({}, noMail, { base_salary: 17000 }), T), "raise Rahul");
check("salary change logged", ok(call("listLogs", { q: "rahul" }, T), "logs").some((l) => /base salary 16000 → base salary 17000/.test(l.details)));
ok(call("saveEmployee", Object.assign({}, noMail, { base_salary: 16000 }), T), "put Rahul back");

const list = ok(call("listEmployees", {}, T), "list employees");
check("active first, then by name", list.map((e) => e.name).join() === "Asha Khan,Imran Shaikh,Rahul Patil,Zoya Shaikh,Old Hand", list.map((e) => e.name));
check("phone keeps its leading zero", list.find((e) => e.id === asha.id).phone === "09876543210");
check("dates stay as text", list.find((e) => e.id === asha.id).doj === "2024-01-12" && list.find((e) => e.id === asha.id).dob === "1998-11-03");

// ---- one slip ----
const next = run("(function () { const t = todayStr_(); const y = Number(t.slice(0, 4)); const m = Number(t.slice(5, 7)); return m === 12 ? y + 1 + '-01' : y + '-' + pad_(m + 1, 2); })()");
refused(call("saveSlip", { employee_id: asha.id, month: next }, T), "no slip for a month that hasn't started", /hasn't started/);
refused(call("saveSlip", { employee_id: asha.id, month: "2023-12" }, T), "no slip before joining", /had not joined/);
refused(call("saveSlip", { employee_id: gone.id, month: "2026-04" }, T), "no slip after leaving", /had left/);
refused(call("saveSlip", { employee_id: asha.id, month: "2026-9" }, T), "month must be yyyy-MM", /salary month/);
refused(call("saveSlip", { employee_id: 999, month: "2026-09" }, T), "unknown employee", /not found/);

let d = ok(call("saveSlip", { employee_id: asha.id, month: "2026-09" }, T), "new draft for Asha, September 2026");
const slipId = d.slip.id;
check("draft starts with the holiday taken: nothing added or deducted", d.slip.status === "draft" && d.slip.days_off === 1 && d.items.length === 0 && d.slip.net_salary === 15000, d);
check("slip carries the employee as they are", d.slip.emp_no === 3 && d.slip.employee_name === "Asha Khan" && d.slip.designation === "Salesperson Kiosk" && d.slip.salary_days === 30 && d.slip.paid_holidays === 1, d.slip);
check("EXISTS code on a second slip", call("saveSlip", { employee_id: asha.id, month: "2026-09" }, T).code === "EXISTS");

// the slip from the plan: 3 days off, overtime, commission, advance
d = ok(call("saveSlip", {
    id: slipId, days_off: 3,
    items: [
        { kind: "earning", category: "Overtime", label: "Overtime (6 hrs)", amount: 1200 },
        { kind: "earning", category: "Commission", label: "Commission", amount: 850 },
        { kind: "deduction", category: "Advance", label: "Advance", amount: 2000 },
    ],
}, T), "save the draft");
check("3 days off → 2 unpaid → 1,000", d.slip.unpaid_days === 2 && d.items.find((i) => i.category === "Unpaid leave").amount === 1000, d);
check("totals", d.slip.earnings_total === 2050 && d.slip.deductions_total === 3000 && d.slip.net_salary === 14050, d.slip);
check("line order: earnings, then leave, then other deductions", d.items.map((i) => i.label).join() === "Overtime (6 hrs),Commission,Unpaid leave,Advance", d.items);
const want = [
    "*** DRAFT - not final ***",
    "",
    "GROOVY BUSINESS GROUP",
    "Salary Slip - September 2026",
    "",
    "Employee : Asha Khan (Emp No. 3)",
    "Role     : Salesperson Kiosk",
    "Location : Kondhwa",
    "Joined   : 12 Jan 2024",
    "",
    "Number of days : 30",
    "Worked days    : 27",
    "Days off       : 3 (1 paid holiday, 2 unpaid)",
    "Paid days      : 28 (30 - 2 unpaid)",
    "",
    "EARNINGS",
    "Base salary                    ₹15,000",
    "Overtime (6 hrs)                ₹1,200",
    "Commission                        ₹850",
    "Total earnings                 ₹17,050",
    "",
    "DEDUCTIONS",
    "Unpaid leave (2 days)           ₹1,000",
    "Advance                         ₹2,000",
    "Total deductions                ₹3,000",
    "",
    "NET SALARY                     ₹14,050",
    "Rupees Fourteen Thousand Fifty only",
    "",
];
check("slip text", d.text.split("\n").slice(0, want.length).join("\n") === want.join("\n"), d.text);
check("slip text ends with the footer", /Generated on \d+ \w+ \d{4}\.\nThis is a computer-generated slip/.test(d.text), d.text);

// the totals are never taken from the app
d = ok(call("saveSlip", { id: slipId, net_salary: 999999, earnings_total: 5, status: "final" }, T), "save with made-up totals");
check("made-up totals ignored", d.slip.net_salary === 14050 && d.slip.status === "draft", d.slip);
check("lines kept when none are sent", d.items.length === 4, d.items);

// days off, every way round
d = ok(call("saveSlip", { id: slipId, days_off: 0 }, T), "no day off");
check("holiday not taken → +500", d.items.find((i) => i.category === "Holiday not taken").amount === 500 && !d.items.find((i) => i.category === "Unpaid leave") && d.slip.net_salary === 15000 + 2050 + 500 - 2000, d);
check("days-off note: holiday not taken", /Days off +: 0 \(holiday not taken, paid extra\)/.test(d.text) && /Worked days +: 30\n/.test(d.text), d.text);
d = ok(call("saveSlip", { id: slipId, days_off: 1 }, T), "one day off");
check("holiday taken → neither line", d.items.every((i) => !i.auto) && /Days off +: 1 \(paid holiday\)/.test(d.text), d);
d = ok(call("saveSlip", { id: slipId, days_off: 1.5 }, T), "one and a half days off");
check("half day unpaid → 250", d.items.find((i) => i.auto).amount === 250 && /Unpaid leave \(half day\)/.test(d.text), d);
d = ok(call("saveSlip", { id: slipId, days_off: 3, leave_amount: 800 }, T), "leave amount typed over");
check("typed-over amount kept", d.items.find((i) => i.auto).amount === 800 && d.auto.leave_amount === 1000 && d.slip.deductions_total === 2800, d);
d = ok(call("saveSlip", { id: slipId, days_off: 3, leave_amount: "" }, T), "back to the worked-out amount");
check("worked-out amount again", d.items.find((i) => i.auto).amount === 1000 && d.slip.net_salary === 14050, d);
refused(call("saveSlip", { id: slipId, days_off: 1.25 }, T), "quarter days refused", /whole or half/);
refused(call("saveSlip", { id: slipId, days_off: 40 }, T), "40 days off refused", /between 0 and 31/);
refused(call("saveSlip", { id: slipId, items: [{ kind: "earning", category: "Bonus", label: "Bonus", amount: -5 }] }, T), "negative line refused", /amount/);
refused(call("saveSlip", { id: slipId, items: [{ kind: "gift", category: "Bonus", label: "Bonus", amount: 5 }] }, T), "unknown kind refused");
check("a refused save changed nothing", ok(call("getSlip", { id: slipId }, T), "get slip").slip.net_salary === 14050);

// a base salary changed on the draft only
d = ok(call("saveSlip", { id: slipId, base_salary: 18000 }, T), "base changed on the slip");
check("leave follows the slip's base", d.items.find((i) => i.auto).amount === 1200 && d.slip.net_salary === 18000 + 2050 - 1200 - 2000, d);
check("the employee's own base is untouched", ok(call("listEmployees", {}, T), "list").find((e) => e.id === asha.id).base_salary === 15000);
ok(call("saveSlip", { id: slipId, base_salary: 15000, notes: "Advance of 2,000 taken on 5 Sep" }, T), "base back, note added");

// a draft follows the profile; the number and name on it change with the employee
ok(call("saveEmployee", Object.assign({}, asha, { designation: "Store Manager" }), T), "promote Asha");
d = ok(call("saveSlip", { id: slipId }, T), "save the draft again");
check("draft picks up the new designation", d.slip.designation === "Store Manager", d.slip);

// negative net cannot be finalized
const big = ok(call("saveSlip", { employee_id: noMail.id, month: "2026-09", items: [{ kind: "deduction", category: "Advance", label: "Advance", amount: 20000 }] }, T), "Rahul: advance bigger than the salary");
check("negative net is shown", big.slip.net_salary === -4000, big.slip);
refused(call("finalizeSlip", { id: big.slip.id }, T), "negative net cannot be finalized", /more than the salary/);
ok(call("deleteSlip", { id: big.slip.id }, T), "delete the draft");
check("deleted draft is gone, with its lines", call("getSlip", { id: big.slip.id }, T).code === "NOT_FOUND" && run(`rows_("Slip_Items").filter((i) => i.slip_id === ${big.slip.id}).length`) === 0);

// ---- finalize: locked, filed in Drive, emailed ----
refused(call("emailSlip", { id: slipId }, T), "a draft cannot be emailed", /Finalize/);
refused(call("saveSlipPdf", { id: slipId }, T), "a draft has no PDF", /Finalize/);
const mailsBefore = env.mails.length;
let fin = call("finalizeSlip", { id: slipId, email: true }, T);
d = ok(fin, "finalize and email");
check("final", d.slip.status === "final" && !!d.slip.finalized_at && !/DRAFT/.test(d.text), d.slip);
check("message says where it went", /Slip finalized\. Emailed to asha@example\.com\./.test(fin.message), fin.message);
const pdf = env.drive.items.get(/\/d\/([^/]+)/.exec(d.slip.pdf_url)[1]);
check("PDF filed by FY, month, number-name-month", pathOf(pdf) === "My Drive/GBG/Groovy Employees/Salary_Slips/FY 2026-27/09/3-Asha-2026-09.pdf", pathOf(pdf));
check("PDF is a PDF", pdf.mime === "application/pdf");
check("PDF holds the slip", ["GROOVY", "Groovy Business Group", "SEPTEMBER 2026", "Asha Khan", "Emp No. 3", "Store Manager", "Unpaid leave (2 days)", "₹14,050", "Rupees Fourteen Thousand Fifty only", "Advance of 2,000"].every((t) => pdf.html.toUpperCase().indexOf(t.toUpperCase()) >= 0), pdf.html);
check("PDF is not marked draft", !/DRAFT/.test(pdf.html));
const mail = env.mails[env.mails.length - 1];
check("one email, to the employee", env.mails.length === mailsBefore + 1 && mail.to === "asha@example.com", mail);
check("email subject", mail.subject === "Salary slip for September 2026 — Groovy Business Group", mail.subject);
check("email body is the slip text", mail.body.indexOf("Hi Asha,") === 0 && mail.body.indexOf(d.text) > 0, mail.body);
check("email carries the PDF", mail.attachments.length === 1 && mail.attachments[0].name === "3-Asha-2026-09.pdf", mail.attachments);
check("slip remembers the email", d.slip.emailed_to === "asha@example.com" && !!d.slip.emailed_at, d.slip);

// a final slip is read-only, and no longer follows the profile
refused(call("saveSlip", { id: slipId, days_off: 0 }, T), "a final slip cannot be edited", /final/);
refused(call("deleteSlip", { id: slipId }, T), "a final slip cannot be deleted", /Reopen/);
refused(call("finalizeSlip", { id: slipId }, T), "cannot finalize twice", /already final/);
ok(call("saveEmployee", Object.assign({}, asha, { designation: "Salesperson Kiosk", name: "Asha K. Khan", base_salary: 20000 }), T), "edit Asha after the slip is final");
d = ok(call("getSlip", { id: slipId }, T), "get the final slip");
check("final slip keeps the old name, role and base", d.slip.employee_name === "Asha Khan" && d.slip.designation === "Store Manager" && d.slip.base_salary === 15000, d.slip);
refused(call("deleteEmployee", { id: asha.id }, T), "an employee with slips cannot be deleted", /has salary slips/);

// a lost reply: the app retries with the same id and nothing happens twice
const firstTry = call("saveSlip", { employee_id: imran.id, month: "2026-09" }, T, undefined, "req-imran-sep-0001");
const retry = call("saveSlip", { employee_id: imran.id, month: "2026-09" }, T, undefined, "req-imran-sep-0001");
check("retry returns the first answer", firstTry.success && retry.success && retry.data.slip.id === firstTry.data.slip.id, retry);
check("retry made no second slip", run(`rows_("Salary_Slips").filter((s) => s.employee_id === ${imran.id}).length`) === 1);
check("new slip starts with the recurring lines", firstTry.data.items.map((i) => i.label).join() === "Travel allowance,Advance repayment" && firstTry.data.slip.net_salary === 32500, firstTry.data);
const m1 = env.mails.length;
const e1 = call("finalizeSlip", { id: firstTry.data.slip.id, email: true }, T, undefined, "req-imran-fin-0001");
const e2 = call("finalizeSlip", { id: firstTry.data.slip.id, email: true }, T, undefined, "req-imran-fin-0001");
check("retried finalize: one email", e1.success && e2.success && env.mails.length === m1 + 1, [e1.message, e2.message]);

// ---- reopen and re-finalize: the file is replaced ----
d = ok(call("reopenSlip", { id: slipId }, T), "reopen Asha's slip");
check("reopened: draft, no file, not emailed", d.slip.status === "draft" && !d.slip.pdf_url && !d.slip.emailed_at && pdf.trashed, d.slip);
check("reopened draft follows the profile again", ok(call("saveSlip", { id: slipId, base_salary: 15000 }, T), "save").slip.employee_name === "Asha K. Khan");
ok(call("saveEmployee", Object.assign({}, asha, { designation: "Salesperson Kiosk" }), T), "Asha's name back");
d = ok(call("finalizeSlip", { id: slipId }, T), "finalize again, no email");
const inFolder = [...env.drive.items.values()].filter((x) => x.kind === "file" && x.name === "3-Asha-2026-09.pdf");
check("one live file of that name", inFolder.filter((x) => !x.trashed).length === 1 && inFolder.length === 2, inFolder.map((x) => x.trashed));
check("not emailed when not asked", !d.slip.emailed_at && env.mails.length === m1 + 1);
// a stray file left under the same name is replaced too
ok(call("saveSlipPdf", { id: slipId }, T), "save the PDF again");
check("still one live file", [...env.drive.items.values()].filter((x) => x.kind === "file" && x.name === "3-Asha-2026-09.pdf" && !x.trashed).length === 1);

// a slip for March is filed under the earlier financial year
const march = ok(call("saveSlip", { employee_id: asha.id, month: "2026-03" }, T), "Asha: March 2026");
d = ok(call("finalizeSlip", { id: march.slip.id }, T), "finalize March");
check("March goes under FY 2025-26", pathOf(env.drive.items.get(/\/d\/([^/]+)/.exec(d.slip.pdf_url)[1])) === "My Drive/GBG/Groovy Employees/Salary_Slips/FY 2025-26/03/3-Asha-2026-03.pdf");

// ---- email problems are reported, never fatal ----
const r = ok(call("saveSlip", { employee_id: noMail.id, month: "2026-09" }, T), "Rahul: September");
fin = call("finalizeSlip", { id: r.slip.id, email: true }, T);
check("no address: finalized, and told why no email", fin.success && fin.data.slip.status === "final" && /no email address/.test(fin.message), fin.message);
check("no address: the PDF is still filed", !!fin.data.slip.pdf_url);
refused(call("emailSlip", { id: r.slip.id }, T), "email without an address", /no email address/);
run("MailApp.getRemainingDailyQuota = () => 0");
const q = call("emailSlip", { id: slipId }, T);
check("daily limit reached", !q.success && q.code === "QUOTA", q);
run("MailApp.getRemainingDailyQuota = () => 100");
// the filed PDF was deleted in Drive: emailing makes a fresh one
env.drive.items.get(/\/d\/([^/]+)/.exec(ok(call("getSlip", { id: slipId }, T), "get").slip.pdf_url)[1]).setTrashed(true);
d = ok(call("emailSlip", { id: slipId }, T), "email after the file was binned");
check("a fresh PDF was made and sent", !env.drive.items.get(/\/d\/([^/]+)/.exec(d.slip.pdf_url)[1]).trashed && env.mails[env.mails.length - 1].attachments[0].name === "3-Asha-2026-09.pdf");
// copied to the address in Settings
ok(call("saveSettings", { settings: { slip_email_cc: "Accounts@GBG.in; owner@gbg.in" } }, T), "set the cc list");
ok(call("emailSlip", { id: slipId }, T), "email with cc");
check("cc on the slip email", env.mails[env.mails.length - 1].cc === "accounts@gbg.in,owner@gbg.in", env.mails[env.mails.length - 1].cc);
refused(call("saveSettings", { settings: { slip_email_cc: "not-an-address" } }, T), "bad cc address", /Not a valid email/);
ok(call("saveSettings", { settings: { slip_email_cc: "" } }, T), "clear the cc list");

// ---- the month: everyone on the payroll, prepare all, email all ----
let month = ok(call("listMonth", { month: "2026-09" }, T), "September payroll");
check("who is on September's payroll", month.rows.map((x) => x.employee.name).join() === "Asha Khan,Imran Shaikh,Rahul Patil,Zoya Shaikh", month.rows.map((x) => x.employee.name));
check("September summary", month.summary.employees === 4 && month.summary.finals === 3 && month.summary.not_started === 1 && month.summary.drafts === 0, month.summary);
check("someone who left in March is on March's payroll, not April's", ok(call("listMonth", { month: "2026-03" }, T), "March").rows.some((x) => x.employee.name === "Old Hand") && !ok(call("listMonth", { month: "2026-04" }, T), "April").rows.some((x) => x.employee.name === "Old Hand"));
check("someone who joined in September is not on August's", !ok(call("listMonth", { month: "2026-08" }, T), "August").rows.some((x) => x.employee.name === "Zoya Shaikh"));
check("no month given → last month", ok(call("listMonth", {}, T), "default month").month === run("lastMonth_(todayStr_())"));
refused(call("prepareMonth", { month: next }, T), "cannot prepare a future month", /hasn't started/);
let prep = call("prepareMonth", { month: "2026-09" }, T);
check("prepare makes only the missing slip", ok(prep, "prepare September").created === 1, prep);
check("prepare again makes nothing", ok(call("prepareMonth", { month: "2026-09" }, T), "prepare again").created === 0);
prep = ok(call("prepareMonth", { month: "2026-08" }, T), "prepare August");
check("August: three drafts", prep.created === 3, prep);
month = ok(call("listMonth", { month: "2026-08" }, T), "August payroll");
check("August drafts carry recurring lines", month.rows.find((x) => x.employee.name === "Imran Shaikh").slip.net_salary === 32500 && month.summary.drafts === 3 && month.summary.total_net === 32500 + 15000 + 16000, month);

// email all: finals not yet sent, skipping those without an address
ok(call("saveEmployee", Object.assign({}, newbie, { email: "zoya@example.com" }), T), "give Zoya an address");
const zoyaSlip = ok(call("listMonth", { month: "2026-09" }, T), "September").rows.find((x) => x.employee.name === "Zoya Shaikh").slip;
ok(call("finalizeSlip", { id: zoyaSlip.id }, T), "finalize Zoya");
const m2 = env.mails.length;
const all = call("emailMonth", { month: "2026-09" }, T);
check("email all: Zoya only (Asha and Imran were sent, Rahul has no address)", ok(all, "email all").sent === 1 && env.mails.length === m2 + 1 && env.mails[m2].to === "zoya@example.com", all);
check("email all names who has no address", all.data.no_email.join() === "Rahul Patil" && all.data.remaining === 0 && /no email address for Rahul Patil/.test(all.message), all);
check("email all again sends nothing", ok(call("emailMonth", { month: "2026-09" }, T), "email all again").sent === 0 && env.mails.length === m2 + 1);
month = ok(call("listMonth", { month: "2026-09" }, T), "September payroll");
check("September: all final, three emailed", month.summary.finals === 4 && month.summary.emailed === 3, month.summary);

// settings: a change affects new slips only
ok(call("saveSettings", { settings: { salary_days: "26", paid_holidays: "2", business_name: "Groovy Business Group", earning_types: " Overtime, Bonus ,overtime, Unpaid leave ", slip_footer: "Thank you." } }, T), "change the payroll settings");
const st = ok(call("getSettings", {}, T), "settings");
check("type list cleaned", st.earning_types === "Overtime, Bonus", st.earning_types);
check("an existing slip keeps its own days", ok(call("getSlip", { id: slipId }, T), "old slip").slip.salary_days === 30);
const jul = ok(call("saveSlip", { employee_id: asha.id, month: "2026-07", days_off: 4 }, T), "new slip after the change");
check("a new slip uses the new settings", jul.slip.salary_days === 26 && jul.slip.paid_holidays === 2 && jul.slip.unpaid_days === 2 && jul.items[0].amount === Math.round((15000 / 26) * 2), jul);
refused(call("saveSettings", { settings: { salary_days: "0" } }, T), "salary days must be 1–31", /between 1 and 31/);
refused(call("saveSettings", { settings: { paid_holidays: "-1" } }, T), "paid holidays cannot be negative");
refused(call("saveSettings", { settings: { currency_symbol: "" } }, T), "currency symbol required");
refused(call("saveSettings", { settings: { deduction_types: " , " } }, T), "at least one deduction type");
ok(call("saveSettings", { settings: { salary_days: "30", paid_holidays: "1" } }, T), "settings back");
ok(call("deleteSlip", { id: jul.slip.id }, T), "delete the July draft");

// ---- an employee's history, home, the log ----
const hist = ok(call("employeeSlips", { employee_id: asha.id }, T), "Asha's slips");
check("history: newest month first", hist.map((s) => s.month).join() === "2026-09,2026-08,2026-03", hist.map((s) => s.month));
const dash = ok(call("dashboard", {}, T), "dashboard");
check("dashboard counts", dash.active === 4 && dash.left === 1 && dash.base_total === 15000 + 32000 + 16000 + 15000, dash);
check("dashboard is about last month", dash.month === run("lastMonth_(todayStr_())") && dash.payroll.month === dash.month, dash);
// a birthday nine days away and one forty days away
const d9 = run("dayFromToday_(9)");
const d40 = run("dayFromToday_(40)");
ok(call("saveEmployee", emp({ emp_no: 20, name: "Soon Birthday", dob: "1995" + d9.slice(4), doj: "2024-01-12" }), T), "birthday soon");
ok(call("saveEmployee", emp({ emp_no: 21, name: "Later Birthday", dob: "1995" + d40.slice(4), doj: "2024-01-12" }), T), "birthday later");
const up = ok(call("dashboard", {}, T), "dashboard").upcoming;
check("upcoming: within 30 days only", up.some((u) => u.name === "Soon Birthday" && u.type === "birthday" && u.days === 9) && !up.some((u) => u.name === "Later Birthday" && u.type === "birthday"), up);
check("upcoming: soonest first", up.every((u, i) => i === 0 || up[i - 1].days <= u.days), up);
const logs = ok(call("listLogs", {}, T), "activity log");
check("log has the main events", ["LOGIN", "CREATE", "FINALIZE", "EMAIL", "REOPEN", "PREPARE"].every((a) => logs.some((l) => l.action === a)), logs.map((l) => l.action));
check("no password or code in the log", !logs.some((l) => /secret1|newpass1/.test(l.details)) && !logs.some((l) => l.details.indexOf(otp) >= 0));

// ---- nothing sensitive is stored ----
const cols = run("Object.keys(SCHEMA.Employees).join()");
check("no bank or ID columns on an employee", !/bank|account|ifsc|pan|aadhaar|aadhar|ssn|national/i.test(cols), cols);

// ---- backup, logout, sheet-side tools ----
const b1 = ctx.monthlyBackup();
const b2 = ctx.monthlyBackup();
const copies = [...env.drive.items.values()].filter((x) => x.kind === "file" && /^Groovy Employees Data \d{4}-\d{2}$/.test(x.name));
check("monthly backup copies the sheet once", b1.copied && !b2.copied && copies.length === 1 && /Groovy Employees\/Back_up\/\d{4}-\d{2}\/Groovy Employees Data/.test(pathOf(copies[0])), copies.map(pathOf));
ctx.backupNow();
check("back up now", /A copy of this sheet is now in Back_up\//.test(env.alerts.pop()));
const reset = run(`resetAdminPassword_("sana@gbg.in")`);
ok(call("login", { email: "sana@gbg.in", password: reset.password }), "login after a sheet-side password reset");
ok(call("logout", {}, T), "logout");
check("logged out", call("listEmployees", {}, T).code === "AUTH_EXPIRED");

// ---- reset all data: employees, slips and the log go; logins and settings stay ----
const count = (tab) => run(`resetReqCache_(), rows_("${tab}").length`);
const TR = ok(call("login", { email: "sana@gbg.in", password: reset.password }), "login before the reset").token;
ok(call("saveSettings", { settings: { slip_footer: "Kept through the reset." } }, TR), "a setting changed before the reset");
const had = { emps: count("Employees"), slips: count("Salary_Slips"), items: count("Slip_Items"), logs: count("Activity_Logs"), users: count("Users") };
check("there is data to clear", had.emps >= 6 && had.slips >= 6 && had.items > 0 && had.logs > 20, had);
const live = (name) => [...env.drive.items.values()].filter((x) => x.name === name && !x.trashed);
const pdfsBefore = [...env.drive.items.values()].filter((x) => x.kind === "file" && /\.pdf$/.test(x.name) && !x.trashed && /Salary_Slips/.test(pathOf(x)) && !x.parent.trashed).length;
const res = run("resetAllData_()");
check("reset reports what it removed", res.cleared.Employees === had.emps && res.cleared.Salary_Slips === had.slips && res.cleared.Slip_Items === had.items && res.cleared.Activity_Logs === had.logs && res.cleared.Sessions >= 1, res.cleared);
check("employees, slips and lines are gone", count("Employees") === 0 && count("Salary_Slips") === 0 && count("Slip_Items") === 0 && count("Sessions") === 0);
check("the log starts again with the reset itself", count("Activity_Logs") === 1 && run(`rows_("Activity_Logs")[0].action`) === "RESET");
check("admin logins are kept", count("Users") === had.users && had.users === 2);
check("everyone is logged out", call("listEmployees", {}, TR).code === "AUTH_EXPIRED");
const TA = ok(call("login", { email: "sana@gbg.in", password: reset.password }), "the same password still works after the reset").token;
const kept = ok(call("getSettings", {}, TA), "settings after the reset");
check("settings are kept", kept.slip_footer === "Kept through the reset." && kept.business_name === "Groovy Business Group" && kept.roles.split("\n").length === 7, kept);
check("the app shows an empty company", ok(call("listEmployees", {}, TA), "list").length === 0 && ok(call("dashboard", {}, TA), "dashboard").active === 0);
check("slip PDFs went to Drive's bin", res.pdfs === pdfsBefore && pdfsBefore >= 3 && live("Salary_Slips").length === 0, [res.pdfs, pdfsBefore]);
const copy = [...env.drive.items.values()].find((x) => x.kind === "file" && / before reset$/.test(x.name));
check("a copy of the sheet was saved first", !!copy && res.backup === copy.parent.name && /Groovy Employees\/Back_up\/[\d -]+ before reset\/Groovy Employees Data/.test(pathOf(copy)), copy && pathOf(copy));
check("earlier backups are untouched", live("Back_up").length === 1 && [...env.drive.items.values()].filter((x) => x.kind === "file" && /^Groovy Employees Data \d{4}-\d{2}$/.test(x.name) && !x.trashed).length === 1);
// and the app is ready to be used for real
const first = ok(call("saveEmployee", emp({ emp_no: 3, name: "Asha Khan", email: "asha@example.com" }), TA), "add an employee after the reset");
check("ids start again", first.id === 1, first.id);
const fresh = ok(call("saveSlip", { employee_id: first.id, month: "2026-09" }, TA), "a slip after the reset");
d = ok(call("finalizeSlip", { id: fresh.slip.id }, TA), "finalize after the reset");
check("a fresh Salary_Slips folder is made", live("Salary_Slips").length === 1 && pathOf(env.drive.items.get(/\/d\/([^/]+)/.exec(d.slip.pdf_url)[1])) === "My Drive/GBG/Groovy Employees/Salary_Slips/FY 2026-27/09/3-Asha-2026-09.pdf");
// if the copy can't be made, nothing is cleared
run("DriveApp.__getFileById = DriveApp.getFileById; DriveApp.getFileById = () => { throw new Error('Drive is down'); }");
let threw = false;
try {
    run("resetAllData_()");
} catch (e) {
    threw = /Drive is down/.test(e.message);
}
run("DriveApp.getFileById = DriveApp.__getFileById");
check("no backup, no reset", threw && count("Employees") === 1 && count("Salary_Slips") === 1);

// the menu item itself: it only runs when RESET is typed and OK is pressed
const answer = (text, button) =>
    run(`SpreadsheetApp.getUi = () => ({ ButtonSet: { OK_CANCEL: 1 }, Button: { OK: "ok", CANCEL: "cancel" }, prompt: (title, msg) => ((__asked = title + "\\n" + msg), { getSelectedButton: () => "${button}", getResponseText: () => "${text}" }) })`);
run("var __asked = ''");
answer("reset", "ok"); // not in capitals
ctx.resetAllData();
check("the wrong word changes nothing", env.alerts.pop() === "Nothing was changed." && count("Employees") === 1);
answer("RESET", "cancel");
ctx.resetAllData();
check("Cancel changes nothing", env.alerts.pop() === "Nothing was changed." && count("Employees") === 1);
check("the box says what goes and what stays", /every employee, every salary slip/.test(run("__asked")) && /Kept: the admins' and managers' logins/.test(run("__asked")) && /Salespeople's logins go with their employees/.test(run("__asked")) && /saved in Back_up first/.test(run("__asked")), run("__asked"));
answer(" RESET ", "ok");
ctx.resetAllData();
const done = env.alerts.pop();
check("RESET + OK clears, and says what happened", count("Employees") === 0 && /All data cleared\./.test(done) && /Employees: 1/.test(done) && /Slip PDFs moved to Drive's bin: 1\./.test(done) && /Back_up\/[\d -]+ before reset/.test(done), done);

// every item in the sheet's menu points at a function that exists
const menu = [];
run(`SpreadsheetApp.getUi = () => { const m = { addItem: (label, fn) => (__menu.push([label, fn]), m), addSeparator: () => m, addToUi: () => m }; return { createMenu: () => m }; }`);
Object.assign(ctx, { __menu: menu });
ctx.onOpen();
check("menu has the reset item", menu.some(([label, fn]) => /^3\. Reset all data/.test(label) && fn === "resetAllData"), menu);
check("every menu item runs a real function", menu.length === 8 && menu.every(([, fn]) => typeof ctx[fn] === "function"), menu);
run(`SpreadsheetApp.getUi = () => { throw new Error("no UI in tests"); }`);

/* ================= demo data loads on a fresh sheet ================= */
{
    const demo = createEnv();
    demo.ctx.setupSheets();
    const p = /Password: (\S+)/.exec(demo.alerts.pop())[1];
    demo.ctx.seedDemo();
    const said = demo.alerts.pop();
    check("demo data loaded", /Demo data loaded: 6 employees/.test(said), said);
    const t = demo.call("login", { email: "owner@groovy.test", password: p }).data.token;
    const dash2 = demo.call("dashboard", {}, t).data;
    check("demo: six active; last month five drafts and the event salesperson on call", dash2.active === 6 && dash2.payroll.drafts === 5 && dash2.payroll.employees === 5 && dash2.payroll.on_call === 1 && dash2.payroll.not_started === 0 && dash2.payroll.finals === 0, dash2);
    check("demo: base total leaves out the one paid per event day", dash2.base_total === 32000 + 18000 + 15000 + 14000 + 16000, dash2.base_total);
    const lastRows = demo.call("listMonth", { month: dash2.month }, t).data.rows;
    check("demo: Ayesha has no slip last month", lastRows.find((x) => x.employee.name === "Ayesha Pathan").slip === null && lastRows.find((x) => x.employee.name === "Ayesha Pathan").employee.pay_type === "event");
    const demoSameer = demo.call("getSlip", { id: lastRows.find((x) => x.employee.name === "Sameer Khan").slip.id }, t).data;
    check("demo: Sameer has a base, unpaid leave and two event days", demoSameer.slip.base_salary === 18000 && demoSameer.items.find((i) => i.category === "Event pay").amount === 1600 && demoSameer.items.find((i) => i.category === "Unpaid leave").amount === 1200, demoSameer.items);
    check("demo: a birthday is coming up", dash2.upcoming.some((u) => u.type === "birthday" && u.days === 9), dash2.upcoming);
    const prev = demo.ctx.lastMonth_(dash2.month + "-01");
    const m = demo.call("listMonth", { month: prev }, t).data;
    check("demo: the month before is final, with PDFs, nothing emailed", m.summary.finals === 6 && m.rows.every((x) => x.slip.pdf_url) && demo.mails.length === 0, m.summary);
    const ay = m.rows.find((x) => x.employee.name === "Ayesha Pathan").slip;
    check("demo: Ayesha's slip that month is four event days plus travel", ay.pay_type === "event" && ay.event_days === 4 && ay.base_salary === 0 && ay.net_salary === 4 * 900 + 300, ay);
    demo.ctx.seedDemo();
    check("demo data refuses to load twice", /already exist/.test(demo.alerts.pop()));
}

/* ================= paid per event day: no base salary ================= */
{
    const ev = createEnv();
    ev.drive.make("folder", "Groovy Kiosk", ev.drive.make("folder", "GBG", ev.drive.root));
    ev.ctx.setupSheets();
    const t = ev.call("login", { email: "owner@groovy.test", password: /Password: (\S+)/.exec(ev.alerts.pop())[1] }).data.token;
    const call2 = (action, payload) => ev.call(action, payload, t);
    const row = (label, amount) => label + " ".repeat(38 - label.length - amount.length) + amount; // a line of the slip
    const person = (o) => Object.assign({ designation: "Salesperson Event", doj: "2025-03-01" }, o);
    const cat = (d, c) => d.items.find((i) => i.category === c);

    // ---- the employee ----
    refused(call2("saveEmployee", person({ emp_no: 4, name: "Ayesha Pathan", pay_type: "event" })), "per event day needs a rate", /rate for an event day/);
    refused(call2("saveEmployee", person({ emp_no: 4, name: "Ayesha Pathan", pay_type: "event", day_rate: -5 })), "a negative rate is refused", /0 or more/);
    const ayesha = ok(call2("saveEmployee", person({ emp_no: 4, name: "Ayesha Pathan", pay_type: "event", day_rate: 800, base_salary: 15000, email: "ayesha@example.com" })), "add someone paid per event day");
    check("no base is kept for them, whatever was sent", ayesha.pay_type === "event" && ayesha.base_salary === 0 && ayesha.day_rate === 800, ayesha);
    refused(call2("saveEmployee", person({ emp_no: 2, name: "Sameer Khan", designation: "Salesperson Kiosk", pay_type: "monthly" })), "a monthly salary still needs a base", /monthly base salary/);
    refused(call2("saveEmployee", person({ emp_no: 2, name: "Sameer Khan", designation: "Salesperson Kiosk" })), "and so does an app that sends no pay type", /monthly base salary/);
    const sameer = ok(call2("saveEmployee", person({ emp_no: 2, name: "Sameer Khan", designation: "Salesperson Kiosk", base_salary: 18000, day_rate: 700 })), "monthly, with a rate for the odd event");
    check("no pay type sent means monthly", sameer.pay_type === "monthly" && sameer.base_salary === 18000 && sameer.day_rate === 700, sameer);
    const logged = ok(call2("listLogs", {}), "log");
    check("the log says how each is paid", logged.some((l) => /Ayesha Pathan.*per event day 800/.test(l.details)) && logged.some((l) => /Sameer Khan.*base salary 18000, event day 700/.test(l.details)), logged.map((l) => l.details));
    check("base total counts the monthly salary only", ok(call2("dashboard", {}), "dashboard").base_total === 18000);

    // ---- the month: only those on a monthly salary are due a slip ----
    let month = ok(call2("listMonth", { month: "2026-09" }), "September");
    check("both are listed", month.rows.map((x) => x.employee.name + ":" + x.employee.pay_type).join() === "Ayesha Pathan:event,Sameer Khan:monthly", month.rows);
    check("one slip due, one person on call", month.summary.employees === 1 && month.summary.on_call === 1 && month.summary.not_started === 1, month.summary);
    check("prepare makes the monthly slip only", ok(call2("prepareMonth", { month: "2026-09" }), "prepare").created === 1);
    const again = call2("prepareMonth", { month: "2026-09" });
    check("prepare again: nothing, and it says who it covers", again.data.created === 0 && /Everyone due a slip already has one/.test(again.message), again.message);
    month = ok(call2("listMonth", { month: "2026-09" }), "September");
    check("still no slip for the event salesperson, and nothing waiting", month.rows[0].slip === null && month.summary.not_started === 0 && month.summary.drafts === 1, month.summary);

    // ---- their slip, started by hand ----
    let d = ok(call2("saveSlip", { employee_id: ayesha.id, month: "2026-09" }), "start Ayesha's slip");
    const id = d.slip.id;
    check("an event slip starts empty: no base, no days off", d.slip.pay_type === "event" && d.slip.base_salary === 0 && d.slip.days_off === 0 && d.slip.paid_holidays === 0 && d.slip.event_days === 0 && d.slip.event_rate === 800 && d.items.length === 0 && d.slip.net_salary === 0, d.slip);
    check("its text has no base salary or days off", !/Base salary/.test(d.text) && !/Days off/.test(d.text) && /EARNINGS\nNone\n/.test(d.text), d.text);
    refused(call2("finalizeSlip", { id }), "nothing to pay cannot be finalized", /Nothing to pay/);
    month = ok(call2("listMonth", { month: "2026-09" }), "September");
    check("now two slips are in hand", month.summary.employees === 2 && month.summary.on_call === 0 && month.summary.drafts === 2, month.summary);

    d = ok(call2("saveSlip", { id, event_days: 5 }), "five event days");
    check("5 days × 800", cat(d, "Event pay").amount === 4000 && cat(d, "Event pay").qty === 5 && cat(d, "Event pay").auto === 1 && d.slip.event_days === 5 && d.slip.net_salary === 4000 && d.auto.event_amount === 4000, d);
    check("the slip says what it was worked out from", d.text.split("\n").includes(row("Event pay (5 days × ₹800)", "₹4,000")) && d.text.split("\n").includes(row("NET SALARY", "₹4,000")), d.text);
    d = ok(call2("saveSlip", { id, base_salary: 9999, days_off: 6, leave_amount: 500, holiday_amount: 500 }), "a base and days off sent for an event slip");
    check("they are ignored", d.slip.base_salary === 0 && d.slip.days_off === 0 && d.items.length === 1 && d.slip.net_salary === 4000, d);
    d = ok(call2("saveSlip", { id, event_days: 2.5 }), "half days");
    check("2.5 days × 800", cat(d, "Event pay").amount === 2000 && /Event pay \(2\.5 days × ₹800\)/.test(d.text), d.text);
    refused(call2("saveSlip", { id, event_days: 40 }), "40 event days refused", /between 0 and 31/);
    refused(call2("saveSlip", { id, event_days: 1.25 }), "quarter event days refused", /whole or half/);
    refused(call2("saveSlip", { id, items: [{ kind: "earning", category: "Bonus", label: "Bonus", amount: -1 }] }), "a bad line is still refused");
    // a different rate for this month only
    d = ok(call2("saveSlip", { id, event_days: 5, event_rate: 1000 }), "a higher rate this month");
    check("the slip's own rate is used", cat(d, "Event pay").amount === 5000 && d.slip.event_rate === 1000 && /5 days × ₹1,000/.test(d.text), d);
    check("the employee's usual rate is untouched", ok(call2("listEmployees", {}), "list").find((e) => e.id === ayesha.id).day_rate === 800);
    // an amount typed over the worked-out one
    d = ok(call2("saveSlip", { id, event_amount: 4500 }), "event amount typed over");
    check("typed amount kept, and the label stops claiming a sum", cat(d, "Event pay").amount === 4500 && d.auto.event_amount === 5000 && d.text.split("\n").includes(row("Event pay (5 days)", "₹4,500")), d.text);
    d = ok(call2("saveSlip", { id, event_rate: 800, event_amount: "" }), "back to the usual rate, worked out");
    // other earnings and deductions work as on any slip
    d = ok(call2("saveSlip", { id, items: [{ kind: "earning", category: "Allowance", label: "Travel", amount: 300 }, { kind: "deduction", category: "Advance", label: "Advance", amount: 1000 }, { kind: "earning", category: "Event pay", label: "sneaky", amount: 99999 }] }), "travel and an advance");
    check("totals", d.slip.earnings_total === 4300 && d.slip.deductions_total === 1000 && d.slip.net_salary === 3300 && d.items.map((i) => i.label).join() === "Event pay,Travel,Advance", d);
    const want = [
        "Employee : Ayesha Pathan (Emp No. 4)",
        "Role     : Salesperson Event",
        "Joined   : 1 Mar 2025",
        "",
        "Number of days : 30",
        "Worked days    : 5 (event days)",
        "",
        "EARNINGS",
        row("Event pay (5 days × ₹800)", "₹4,000"),
        row("Travel", "₹300"),
        row("Total earnings", "₹4,300"),
        "",
        "DEDUCTIONS",
        row("Advance", "₹1,000"),
        row("Total deductions", "₹1,000"),
        "",
        row("NET SALARY", "₹3,300"),
        "Rupees Three Thousand Three Hundred only",
    ].join("\n");
    check("the whole event slip", d.text.indexOf(want) > 0, d.text);

    const fin = call2("finalizeSlip", { id, email: true });
    d = ok(fin, "finalize the event slip");
    const pdf = ev.drive.items.get(/\/d\/([^/]+)/.exec(d.slip.pdf_url)[1]);
    check("filed like any slip", pathOf(pdf) === "My Drive/GBG/Groovy Employees/Salary_Slips/FY 2026-27/09/4-Ayesha-2026-09.pdf" && /Emailed to ayesha@example\.com/.test(fin.message), pathOf(pdf));
    check("PDF: event days worked, the event line, no base, no days off, no paid days", ["Number of days", "Worked days", "5 event days", "Event pay (5 days × ₹800)", "₹3,300", "Travel"].every((x) => pdf.html.indexOf(x) >= 0) && !/Base salary/.test(pdf.html) && !/Days off/i.test(pdf.html) && !/Paid days/.test(pdf.html), pdf.html.slice(-1500));
    check("the email is the same slip", ev.mails[ev.mails.length - 1].body.indexOf(want) > 0);

    // ---- someone on a monthly salary who also worked two event days ----
    const sSlip = month.rows.find((x) => x.employee.name === "Sameer Khan").slip.id;
    d = ok(call2("saveSlip", { id: sSlip, event_days: 2, days_off: 3 }), "Sameer: two event days and three days off");
    check("base, event pay at his rate, and unpaid leave together", d.slip.pay_type === "monthly" && d.slip.base_salary === 18000 && cat(d, "Event pay").amount === 1400 && cat(d, "Unpaid leave").amount === 1200 && d.slip.net_salary === 18000 + 1400 - 1200, d);
    const lines = d.text.split("\n");
    check("his slip keeps the base row, with event pay after it", lines.indexOf(row("Base salary", "₹18,000")) > 0 && lines.indexOf(row("Event pay (2 days × ₹700)", "₹1,400")) === lines.indexOf(row("Base salary", "₹18,000")) + 1 && /Days off +: 3 \(1 paid holiday, 2 unpaid\)/.test(d.text), d.text);
    d = ok(call2("saveSlip", { id: sSlip, event_days: 0 }), "no event days after all");
    check("the event line goes", !cat(d, "Event pay") && d.slip.net_salary === 18000 - 1200, d.items);
    ok(call2("finalizeSlip", { id: sSlip }), "finalize Sameer");
    d = ok(call2("getSlip", { id: sSlip }), "get Sameer's slip");
    check("his PDF keeps the days-off box and the base row", /Days off/.test(ev.drive.items.get(/\/d\/([^/]+)/.exec(d.slip.pdf_url)[1]).html) && /Base salary/.test(ev.drive.items.get(/\/d\/([^/]+)/.exec(d.slip.pdf_url)[1]).html));

    // ---- a month she did not work: listed, nothing pending ----
    ok(call2("prepareMonth", { month: "2026-08" }), "prepare August");
    month = ok(call2("listMonth", { month: "2026-08" }), "August");
    check("August: Sameer's draft, Ayesha on call, nothing to start", month.summary.employees === 1 && month.summary.on_call === 1 && month.summary.not_started === 0 && month.rows[0].slip === null, month.summary);
    check("history shows the slip as event days", ok(call2("employeeSlips", { employee_id: ayesha.id }), "history").map((x) => x.pay_type + ":" + x.event_days).join() === "event:5");

    // ---- changing how someone is paid ----
    const moved = ok(call2("saveEmployee", Object.assign({}, sameer, { pay_type: "event", day_rate: 900 })), "Sameer moves to per event day");
    check("his base is dropped, and it is logged", moved.base_salary === 0 && moved.pay_type === "event" && ok(call2("listLogs", { q: "sameer" }), "log").some((l) => /base salary 18000, event day 700 → per event day 900/.test(l.details)));
    check("his final slip is as it was", ok(call2("getSlip", { id: sSlip }), "slip").slip.base_salary === 18000);
    const augDraft = month.rows.find((x) => x.employee.name === "Sameer Khan").slip.id;
    check("an open draft keeps the pay type it was made with", ok(call2("saveSlip", { id: augDraft }), "save the August draft").slip.pay_type === "monthly");

    // "Event pay" belongs to the app: it cannot be made an earning type by hand
    ok(call2("saveSettings", { settings: { earning_types: "Event pay, Bonus" } }), "try to add Event pay as a type");
    check("it is dropped from the list", ok(call2("getSettings", {}), "settings").earning_types === "Bonus");
}

/* ================= an alternative number, and paid holidays of their own ================= */
{
    const ph = createEnv();
    ph.drive.make("folder", "Groovy Kiosk", ph.drive.make("folder", "GBG", ph.drive.root));
    ph.ctx.setupSheets();
    const t = ph.call("login", { email: "owner@groovy.test", password: /Password: (\S+)/.exec(ph.alerts.pop())[1] }).data.token;
    const call3 = (action, payload) => ph.call(action, payload, t);
    const person = (o) => Object.assign({ designation: "Salesperson Kiosk", doj: "2024-01-12", base_salary: 15000 }, o);
    const cat = (d, c) => d.items.find((i) => i.category === c);

    // ---- the profile ----
    const usual = ok(call3("saveEmployee", person({ emp_no: 1, name: "Usual Holidays" })), "add someone with the usual holidays");
    check("blank paid holidays and alternative number by default", usual.paid_holidays === "" && usual.alt_phone === "", usual);
    refused(call3("saveEmployee", person({ emp_no: 2, name: "Bad", paid_holidays: "-1" })), "paid holidays cannot be negative", /Paid holidays a month/);
    refused(call3("saveEmployee", person({ emp_no: 2, name: "Bad", paid_holidays: "1.3" })), "paid holidays in whole or half days", /Paid holidays a month/);
    refused(call3("saveEmployee", person({ emp_no: 2, name: "Bad", paid_holidays: "40" })), "no more than 31 paid holidays", /Paid holidays a month/);
    refused(call3("saveEmployee", person({ emp_no: 2, name: "Bad", paid_holidays: "two" })), "paid holidays must be a number", /Paid holidays a month/);
    const two = ok(call3("saveEmployee", person({ emp_no: 2, name: "Two Holidays", phone: "09876543210", alt_phone: " 02026543210 ", paid_holidays: " 2 " })), "add someone with 2 paid holidays and a second number");
    check("saved as typed: second number keeps its leading zero", two.alt_phone === "02026543210" && two.paid_holidays === "2" && two.phone === "09876543210", two);
    const listed = ok(call3("listEmployees", {}), "list").find((e) => e.id === two.id);
    check("and reads back from the sheet the same", listed.alt_phone === "02026543210" && listed.paid_holidays === "2", listed);
    const none = ok(call3("saveEmployee", person({ emp_no: 3, name: "No Holidays", paid_holidays: "0" })), "add someone with no paid holidays");
    check("0 is kept as 0, not as blank", none.paid_holidays === "0", none);
    const half = ok(call3("saveEmployee", person({ emp_no: 4, name: "Half Holidays", paid_holidays: "1.5" })), "half days");
    check("1.5 is kept", half.paid_holidays === "1.5", half);
    check("a change of paid holidays is logged", ok(call3("listLogs", { q: "two holidays" }), "logs").some((l) => /2 paid holidays a month/.test(l.details)));

    // ---- their slips ----
    let d = ok(call3("saveSlip", { employee_id: two.id, month: "2026-09" }), "a slip for the one with 2");
    check("the slip has their 2 paid holidays, taken: nothing added or deducted", d.slip.paid_holidays === 2 && d.slip.days_off === 2 && d.items.length === 0 && d.slip.net_salary === 15000, d.slip);
    d = ok(call3("saveSlip", { id: d.slip.id, days_off: 3 }), "3 days off");
    check("3 days off is 1 unpaid", d.slip.unpaid_days === 1 && cat(d, "Unpaid leave").amount === 500 && d.slip.net_salary === 14500, d);
    check("the slip text says 2 paid holidays", /Days off +: 3 \(2 paid holidays, 1 unpaid\)/.test(d.text), d.text);
    d = ok(call3("saveSlip", { id: d.slip.id, days_off: 0 }), "no days off");
    check("2 holidays not taken are paid extra", cat(d, "Holiday not taken").amount === 1000 && d.slip.net_salary === 16000, d);
    d = ok(call3("saveSlip", { employee_id: usual.id, month: "2026-09" }), "a slip for the one with the usual");
    check("blank uses the number in Settings", d.slip.paid_holidays === 1 && d.slip.days_off === 1, d.slip);
    d = ok(call3("saveSlip", { employee_id: none.id, month: "2026-09" }), "a slip for the one with none");
    check("0 means every day off is unpaid", d.slip.paid_holidays === 0 && d.slip.days_off === 0 && d.slip.net_salary === 15000, d.slip);
    ok(call3("prepareMonth", { month: "2026-09" }), "prepare the rest of the month");
    const halfId = ok(call3("listMonth", { month: "2026-09" }), "month").rows.find((r) => r.employee.id === half.id).slip.id;
    const halfSlip = ok(call3("getSlip", { id: halfId }), "their prepared slip").slip;
    check("Prepare drafts uses their own number too", halfSlip.paid_holidays === 1.5 && halfSlip.days_off === 1.5 && halfSlip.net_salary === 15000, halfSlip);

    // a change to the profile leaves the slips already made alone, and applies to the next one
    const twoSlip = ok(call3("listMonth", { month: "2026-09" }), "month").rows.find((r) => r.employee.id === two.id).slip;
    ok(call3("saveEmployee", Object.assign({}, two, { paid_holidays: "3" })), "give them 3");
    check("their September draft keeps 2", ok(call3("getSlip", { id: twoSlip.id }), "slip").slip.paid_holidays === 2);
    check("their August slip has 3", ok(call3("saveSlip", { employee_id: two.id, month: "2026-08" }), "August").slip.paid_holidays === 3);
    ok(call3("saveEmployee", Object.assign({}, two, { paid_holidays: "" })), "back to the usual");
    check("cleared, they follow Settings again", ok(call3("saveSlip", { employee_id: two.id, month: "2026-07" }), "July").slip.paid_holidays === 1);
    ok(call3("saveSettings", { settings: { paid_holidays: "2" } }), "Settings to 2");
    check("and pick up a change in Settings", ok(call3("saveSlip", { employee_id: two.id, month: "2026-06" }), "June").slip.paid_holidays === 2);
    check("while someone with their own number keeps it", ok(call3("saveSlip", { employee_id: none.id, month: "2026-06" }), "June").slip.paid_holidays === 0);

    // someone paid per event day has no holiday rule, whatever their profile says
    const ev = ok(call3("saveEmployee", person({ emp_no: 9, name: "Event Holidays", designation: "Salesperson Event", pay_type: "event", day_rate: 800, paid_holidays: "2" })), "per event day, with paid holidays sent");
    d = ok(call3("saveSlip", { employee_id: ev.id, month: "2026-09", event_days: 3 }), "their slip");
    check("their slip has no paid holidays", d.slip.paid_holidays === 0 && d.slip.days_off === 0 && !cat(d, "Holiday not taken") && d.slip.net_salary === 2400, d.slip);
}

/* ================= days off by kind, and by date ================= */
{
    const dz = createEnv();
    dz.drive.make("folder", "Groovy Kiosk", dz.drive.make("folder", "GBG", dz.drive.root));
    dz.ctx.setupSheets();
    const t = dz.call("login", { email: "owner@groovy.test", password: /Password: (\S+)/.exec(dz.alerts.pop())[1] }).data.token;
    const c4 = (action, payload) => dz.call(action, payload, t);
    const dzRun = (code) => vm.runInContext(code, dz.ctx);
    const person = (o) => Object.assign({ designation: "Salesperson Kiosk", doj: "2024-01-12", base_salary: 15000 }, o);
    const cat = (d, c) => d.items.find((i) => i.category === c);
    const counts = (d) => [d.slip.paid_off, d.slip.paid_half, d.slip.unpaid_off, d.slip.unpaid_half];
    const off = (po, ph, uo, uh) => ({ paid_off: po, paid_half: ph, unpaid_off: uo, unpaid_half: uh });

    const one = ok(c4("saveEmployee", person({ emp_no: 1, name: "One Holiday" })), "add someone with 1 paid holiday");
    const two = ok(c4("saveEmployee", person({ emp_no: 2, name: "Two Holidays", paid_holidays: "2" })), "add someone with 2");
    const ev = ok(c4("saveEmployee", person({ emp_no: 3, name: "Event Only", designation: "Salesperson Event", pay_type: "event", day_rate: 800 })), "add someone paid per event day");

    // ---- typed counts ----
    let d = ok(c4("saveSlip", { employee_id: one.id, month: "2026-09" }), "a new draft");
    const oneId = d.slip.id;
    check("a new draft has its paid holiday taken, and no dates", counts(d).join() === "1,0,0,0" && JSON.stringify(d.slip.day_marks) === "{}" && d.slip.net_salary === 15000, d.slip);
    d = ok(c4("saveSlip", Object.assign({ id: oneId }, off(1, 0, 2, 0))), "1 paid + 2 unpaid");
    check("2 unpaid days deducted", d.slip.days_off === 3 && d.slip.unpaid_days === 2 && cat(d, "Unpaid leave").amount === 1000 && d.slip.net_salary === 14000 && counts(d).join() === "1,0,2,0", d.slip);
    d = ok(c4("saveSlip", Object.assign({ id: oneId }, off(0, 2, 0, 0))), "2 paid half days");
    check("2 paid half days use the paid holiday: nothing added or deducted", d.slip.days_off === 1 && d.items.length === 0 && d.slip.net_salary === 15000, d);
    check("and the slip says so", /Days off +: 1 \(paid holiday\)/.test(d.text), d.text);
    refused(c4("saveSlip", Object.assign({ id: oneId }, off(2, 0, 0, 0))), "paid over the paid holidays", /can't be more than the 1 paid holiday$/);
    refused(c4("saveSlip", Object.assign({ id: oneId }, off(1, 1, 0, 0))), "paid half days count against them too", /can't be more than the 1 paid holiday/);
    refused(c4("saveSlip", Object.assign({ id: oneId }, off(0, 0, 1, 0))), "unpaid while a paid holiday is left", /Use the paid holidays first: 1 day left/);
    refused(c4("saveSlip", Object.assign({ id: oneId }, off(0, 1, 0, 1))), "unpaid half day while half a holiday is left", /Use the paid holidays first: half day left/);
    refused(c4("saveSlip", Object.assign({ id: oneId }, off(1, 0, 1.5, 0))), "counts are whole numbers", /whole days and half days/);
    refused(c4("saveSlip", Object.assign({ id: oneId }, off(1, 0, 31, 0))), "no more than 31 days off", /more than 31/);
    d = ok(c4("saveSlip", Object.assign({ id: oneId }, off(0, 1, 1, 0))), "half a holiday left beside a whole unpaid day");
    check("a day deducted, half a day paid extra", cat(d, "Unpaid leave").amount === 500 && cat(d, "Holiday not taken").amount === 250 && d.slip.net_salary === 14750, d);
    check("the editor gets the half day's worked-out amount", d.auto.holiday_amount === 250 && d.auto.leave_amount === 500, d.auto);
    check("the slip says what it came to", /Days off +: 1\.5 \(0\.5 paid, 1 unpaid, half day of holiday not taken, paid extra\)/.test(d.text), d.text);
    d = ok(c4("saveSlip", { id: oneId, days_off: 2.5 }), "an app from before sends a total");
    check("a total is split, paid first", counts(d).join() === "1,0,1,1" && d.slip.unpaid_days === 1.5 && cat(d, "Unpaid leave").amount === 750, d.slip);
    d = ok(c4("saveSlip", { id: oneId, notes: "only a note" }), "save with no days off sent");
    check("the counts stay", counts(d).join() === "1,0,1,1", d.slip);

    // ---- dates ----
    d = ok(c4("saveSlip", { employee_id: two.id, month: "2026-09" }), "a draft for the one with 2");
    const twoId = d.slip.id;
    check("their draft has 2 paid days taken", counts(d).join() === "2,0,0,0", d.slip);
    const marks = { 2: "paid", 24: "paid", 3: "unpaid", 25: "unpaid", 4: "unpaid_half", 27: "unpaid_half", 5: "event", 12: "event", 31: "paid", 6: "nap" };
    d = ok(c4("saveSlip", Object.assign({ id: twoId, day_marks: marks, event_days: 9, event_rate: 800 }, off(0, 0, 0, 0))), "mark the dates");
    check("the dates decide the counts, not the numbers sent", counts(d).join() === "2,0,2,2" && d.slip.days_off === 5 && d.slip.unpaid_days === 3, d.slip);
    check("and the event days", d.slip.event_days === 2 && cat(d, "Event pay").amount === 1600, d.slip);
    check("the money", cat(d, "Unpaid leave").amount === 1500 && d.slip.net_salary === 15000 - 1500 + 1600, d.slip);
    check("a date outside the month and an unknown mark are dropped", JSON.stringify(d.slip.day_marks) === JSON.stringify({ 2: "paid", 3: "unpaid", 4: "unpaid_half", 5: "event", 12: "event", 24: "paid", 25: "unpaid", 27: "unpaid_half" }), d.slip.day_marks);
    const text = d.text.split("\n");
    const at = text.indexOf("Days off       : 5 (2 paid holidays, 3 unpaid)");
    check(
        "the slip lists the dates under Days off, then the event days",
        at > 0 &&
            text[at + 1] === "Paid off       : 2nd, 24th" &&
            text[at + 2] === "Unpaid off     : 3rd, 25th" &&
            text[at + 3] === "Unpaid ½ off   : 4th, 27th" &&
            text[at + 4] === "Paid days      : 27 (30 - 3 unpaid)" &&
            text[at + 5] === "Event days     : 5th, 12th" &&
            text[at + 6] === "" &&
            text[at - 1] === "Worked days    : 25" &&
            text[at - 2] === "Number of days : 30",
        text.slice(at - 2, at + 7),
    );
    const html = dzRun(`resetReqCache_(), slipPdfHtml_(findBy_("Salary_Slips", "id", ${twoId}), itemsOf_(${twoId}))`);
    check("the PDF lists them too", /<b>Paid off:<\/b> 2nd, 24th/.test(html) && /<b>Unpaid ½ off:<\/b> 4th, 27th/.test(html) && /<b>Event days:<\/b> 5th, 12th/.test(html), html.slice(0, 200));
    d = ok(c4("saveSlip", { id: twoId, notes: "kept" }), "save without sending the dates");
    check("the dates stay, and still decide", counts(d).join() === "2,0,2,2" && d.slip.event_days === 2 && d.slip.day_marks[24] === "paid", d.slip);
    refused(c4("saveSlip", { id: twoId, day_marks: { 2: "paid", 3: "unpaid" } }), "dates break the rules like counts do", /Use the paid holidays first: 1 day left/);
    refused(c4("saveSlip", { id: twoId, day_marks: { 2: "paid", 3: "paid", 4: "paid" } }), "three paid dates against two paid holidays", /more than the 2 paid holidays/);

    // a long list carries on below, lined up, within the slip's width
    const many = { 1: "paid", 2: "paid" };
    for (let i = 3; i <= 22; i++) many[i] = "unpaid";
    d = ok(c4("saveSlip", { id: twoId, day_marks: many }), "20 unpaid days");
    const rows = d.text.split("\n");
    const first = rows.findIndex((r) => r.startsWith("Unpaid off     : "));
    const block = [rows[first]].concat(rows.slice(first + 1).filter((r, i, all) => all.slice(0, i + 1).every((x) => x.startsWith("                 "))));
    check(
        "long lists wrap within 38 characters, lined up",
        first > 0 && block.length > 1 && block.every((r) => r.length <= 38) && block.join(" ").replace(/\s+/g, " ").includes("3rd, 4th, 5th") && block[block.length - 1].trim().endsWith("22nd"),
        block,
    );

    // clearing the dates: the numbers sent count again
    d = ok(c4("saveSlip", Object.assign({ id: twoId, day_marks: {}, event_days: 2 }, off(2, 0, 1, 0))), "clear the dates");
    check("no dates, and the counts typed", JSON.stringify(d.slip.day_marks) === "{}" && counts(d).join() === "2,0,1,0" && d.slip.event_days === 2 && !/Paid off/.test(d.text), d.slip);

    // finalized, the dates are on the slip for good
    ok(c4("saveSlip", { id: twoId, day_marks: { 9: "paid", 10: "paid", 11: "unpaid" } }), "mark again");
    d = ok(c4("finalizeSlip", { id: twoId }), "finalize");
    check("a final slip keeps its dates", /\nPaid off       : 9th, 10th\n/.test(d.text) && /\nUnpaid off     : 11th\n/.test(d.text) && d.slip.status === "final", d.text);

    // ---- someone paid per event day ----
    d = ok(c4("saveSlip", { employee_id: ev.id, month: "2026-09", day_marks: { 2: "paid", 5: "event", 6: "event", 7: "event" } }), "their slip, with dates");
    check("only event dates are kept for them", JSON.stringify(d.slip.day_marks) === JSON.stringify({ 5: "event", 6: "event", 7: "event" }) && counts(d).join() === "0,0,0,0", d.slip);
    check("3 event dates → 3 days paid", d.slip.event_days === 3 && d.slip.net_salary === 2400, d.slip);
    check("their slip lists the event days, with no days off", /\nWorked days    : 3 \(event days\)\nEvent days     : 5th, 6th, 7th\n/.test(d.text) && !/Days off/.test(d.text) && !/Paid days/.test(d.text), d.text);

    // ---- Prepare drafts ----
    ok(c4("prepareMonth", { month: "2026-08" }), "prepare August");
    const aug = ok(c4("listMonth", { month: "2026-08" }), "August").rows.find((r) => r.employee.id === two.id).slip;
    d = ok(c4("getSlip", { id: aug.id }), "their prepared draft");
    check("a prepared draft has the paid holidays taken, no dates", counts(d).join() === "2,0,0,0" && JSON.stringify(d.slip.day_marks) === "{}" && d.slip.net_salary === 15000, d.slip);
}

/* ================= number of days, worked days, paid days ================= */
{
    const nd = createEnv();
    nd.drive.make("folder", "Groovy Kiosk", nd.drive.make("folder", "GBG", nd.drive.root));
    nd.ctx.setupSheets();
    const t = nd.call("login", { email: "owner@groovy.test", password: /Password: (\S+)/.exec(nd.alerts.pop())[1] }).data.token;
    const c5 = (action, payload) => nd.call(action, payload, t);
    const ndRun = (code) => vm.runInContext(code, nd.ctx);
    const person = (o) => Object.assign({ designation: "Salesperson Kiosk", doj: "2024-01-12", base_salary: 15000 }, o);
    const off = (po, ph, uo, uh) => ({ paid_off: po, paid_half: ph, unpaid_off: uo, unpaid_half: uh });
    const has = (d, line) => d.text.split("\n").includes(line);

    // ---- a whole month ----
    const full = ok(c5("saveEmployee", person({ emp_no: 1, name: "Whole Month" })), "add someone here all month");
    let d = ok(c5("saveSlip", { employee_id: full.id, month: "2026-09" }), "their September draft");
    const fullId = d.slip.id;
    check("a whole month: 1st to 30th", d.slip.from_day === 1 && d.slip.to_day === 30 && d.slip.month_days === 30, d.slip);
    check("the holiday taken: 29 worked, 30 paid", has(d, "Number of days : 30") && has(d, "Worked days    : 29") && has(d, "Paid days      : 30") && d.slip.worked_days === 29 && d.slip.paid_days === 30, d.text);
    d = ok(c5("saveSlip", Object.assign({ id: fullId }, off(1, 0, 2, 0))), "1 paid + 2 unpaid");
    check("27 worked, 28 paid", has(d, "Worked days    : 27") && has(d, "Paid days      : 28 (30 - 2 unpaid)"), d.text);
    d = ok(c5("saveSlip", Object.assign({ id: fullId }, off(1, 0, 1, 1))), "1 paid + 1.5 unpaid");
    check("half days count half", has(d, "Worked days    : 27.5") && has(d, "Paid days      : 28.5 (30 - 1.5 unpaid)"), d.text);
    const oct = ok(c5("saveSlip", { employee_id: full.id, month: "2026-10" }), "October");
    check("October has 31 days", has(oct, "Number of days : 31") && has(oct, "Worked days    : 30"), oct.text);
    const html = ndRun(`resetReqCache_(), slipPdfHtml_(findBy_("Salary_Slips", "id", ${fullId}), itemsOf_(${fullId}))`);
    check("the PDF has the days", ["Number of days", "Worked days", "27.5", "Paid days", "28.5 (30 - 1.5 unpaid)"].every((x) => html.indexOf(x) >= 0), html.slice(-2500));
    const row = ok(c5("listMonth", { month: "2026-09" }), "September").rows.find((r) => r.employee.id === full.id).slip;
    check("the Payroll list has the days", row.month_days === 30 && row.worked_days === 27.5 && row.paid_days === 28.5, row);

    // ---- joined on the 10th ----
    const joiner = ok(c5("saveEmployee", person({ emp_no: 2, name: "New Joiner", doj: "2026-09-10" })), "add someone who joined on the 10th");
    d = ok(c5("saveSlip", { employee_id: joiner.id, month: "2026-09", day_marks: { 5: "event", 12: "event" }, event_rate: 800 }), "their first slip");
    const joinId = d.slip.id;
    check("their days start on the 10th", d.slip.from_day === 10 && d.slip.to_day === 30 && has(d, "Number of days : 21 (from 10th)") && has(d, "Worked days    : 20"), d.text);
    check("a date before they joined is dropped", JSON.stringify(d.slip.day_marks) === JSON.stringify({ 12: "event" }) && d.slip.event_days === 1, d.slip);
    check("the editor gets their full base, for the part-month suggestion", d.employee.base_salary === 15000 && d.slip.base_salary === 15000, d.employee);
    refused(c5("saveSlip", Object.assign({ id: joinId, day_marks: {} }, off(1, 0, 21, 0))), "more days off than days employed", /Days off can't be more than the number of days \(21\)/);
    refused(c5("saveSlip", { id: joinId, day_marks: {}, event_days: 22 }), "more event days than days employed", /Event days can't be more than the number of days \(21\)/);
    ok(c5("saveSlip", { id: joinId, base_salary: 10500 }), "use the part-month base");
    check("the part-month base is kept, the days stay", ok(c5("getSlip", { id: joinId }), "slip").slip.base_salary === 10500);

    // ---- left on the 20th, and both in one month ----
    const leaver = ok(c5("saveEmployee", person({ emp_no: 3, name: "Leaver" })), "add someone who will leave");
    ok(c5("setEmployeeStatus", { id: leaver.id, status: "left", dol: "2026-09-20" }), "they left on the 20th");
    d = ok(c5("saveSlip", { employee_id: leaver.id, month: "2026-09" }), "their last slip");
    check("their days end on the 20th", d.slip.from_day === 1 && d.slip.to_day === 20 && has(d, "Number of days : 20 (to 20th)") && has(d, "Worked days    : 19"), d.text);
    const both = ok(c5("saveEmployee", person({ emp_no: 4, name: "Short Stay", doj: "2026-09-10" })), "add someone for a short stay");
    ok(c5("setEmployeeStatus", { id: both.id, status: "left", dol: "2026-09-20" }), "gone on the 20th");
    d = ok(c5("saveSlip", { employee_id: both.id, month: "2026-09" }), "their only slip");
    check("10th to 20th", has(d, "Number of days : 11 (10th to 20th)"), d.text);
    const last = ok(c5("saveEmployee", person({ emp_no: 5, name: "Last Day", doj: "2026-09-30", paid_holidays: "2" })), "add someone who joined on the 30th");
    d = ok(c5("saveSlip", { employee_id: last.id, month: "2026-09" }), "their slip");
    check("1 day employed: no more than 1 day off assumed", d.slip.days_off === 1 && has(d, "Number of days : 1 (from 30th)") && has(d, "Worked days    : 0"), d.text);

    // ---- a final slip keeps its days, whatever happens to the profile ----
    ok(c5("finalizeSlip", { id: fullId }), "finalize the whole-month slip");
    ok(c5("setEmployeeStatus", { id: full.id, status: "left", dol: "2026-09-15" }), "then mark them as having left mid-September");
    d = ok(c5("getSlip", { id: fullId }), "the final slip");
    check("the final slip's days don't move", d.slip.to_day === 30 && has(d, "Number of days : 30"), d.text);
    // a draft follows the profile, and can't be finalized with more days off than the days now employed
    ok(c5("setEmployeeStatus", { id: leaver.id, status: "active" }), "the leaver is back");
    d = ok(c5("saveSlip", { id: ok(c5("listMonth", { month: "2026-09" }), "month").rows.find((r) => r.employee.id === leaver.id).slip.id, notes: "back" }), "save their draft");
    check("a draft follows the profile", d.slip.to_day === 30 && has(d, "Number of days : 30"), d.text);
    ok(c5("saveSlip", Object.assign({ id: d.slip.id }, off(1, 0, 3, 0))), "4 days off");
    ok(c5("setEmployeeStatus", { id: leaver.id, status: "left", dol: "2026-09-03" }), "they left on the 3rd after all");
    refused(c5("finalizeSlip", { id: d.slip.id }), "finalizing with more days off than days employed", /Days off can't be more than the number of days \(3\)/);
}

/* ================= a sheet from before this update ================= */
{
    // take the new columns out of the schema, set up, and add data the way the previous version did
    const old = createEnv();
    const oldRun = (code) => vm.runInContext(code, old.ctx);
    oldRun(`var __tabs = {}; ["Kiosks", "Roster"].forEach((t) => { __tabs[t] = SCHEMA[t]; delete SCHEMA[t]; });
        var __new = { Employees: ["pay_type", "day_rate", "alt_phone", "paid_holidays", "kiosk_id"], Salary_Slips: ["pay_type", "event_days", "event_rate", "paid_off", "paid_half", "unpaid_off", "unpaid_half", "day_marks", "from_day", "to_day"] }; var __types = {};
        Object.keys(__new).forEach((t) => __new[t].forEach((k) => { __types[t + "." + k] = SCHEMA[t][k]; delete SCHEMA[t][k]; }));
        var __w = [Object.keys(SCHEMA.Employees).length, Object.keys(SCHEMA.Salary_Slips).length]; // how wide the old tabs are`);
    old.ctx.setupSheets();
    const t = old.call("login", { email: "owner@groovy.test", password: /Password: (\S+)/.exec(old.alerts.pop())[1] }).data.token;
    const asha = ok(old.call("saveEmployee", { emp_no: 3, name: "Asha Khan", designation: "Salesperson Kiosk", doj: "2024-01-12", base_salary: 15000 }, t), "old version: add an employee");
    // the code here is today's, which looks at the roster: an old sheet had none
    oldRun(`var __row = rosterRow_; rosterRow_ = () => null;`);
    const slip = ok(old.call("saveSlip", { employee_id: asha.id, month: "2026-09", days_off: 3 }, t), "old version: a slip");
    ok(old.call("finalizeSlip", { id: slip.slip.id }, t), "old version: finalize");
    const snapshot = `resetReqCache_(), JSON.stringify([sheet_("Employees").getRange(2, 1, 1, __w[0]).getValues(), sheet_("Salary_Slips").getRange(2, 1, 1, __w[1]).getValues()])`;
    const before = oldRun(snapshot);

    // the new code arrives
    oldRun(`rosterRow_ = __row; Object.keys(__tabs).forEach((t) => (SCHEMA[t] = __tabs[t])); Object.keys(__new).forEach((t) => __new[t].forEach((k) => (SCHEMA[t][k] = __types[t + "." + k])));`);
    check("before Setup is run, the app says to run it", old.call("listEmployees", {}, t).code === "SETUP" && /run Groovy Employees → 1\. Setup/.test(old.call("listMonth", { month: "2026-09" }, t).message));
    old.ctx.setupSheets();
    const said = old.alerts.pop();
    check("Setup adds the roster's tabs", /Kiosks/.test(said) && /Roster/.test(said) && !!old.ss.getSheetByName("Kiosks") && !!old.ss.getSheetByName("Roster"), said);
    check("Setup adds the columns and says so", /Employees \(\+pay_type, day_rate, alt_phone, paid_holidays, kiosk_id\)/.test(said) && /Salary_Slips \(\+pay_type, event_days, event_rate, paid_off, paid_half, unpaid_off, unpaid_half, day_marks, from_day, to_day\)/.test(said), said);
    check("the rows already there are untouched", oldRun(snapshot) === before && before.length > 200);
    const e = ok(old.call("listEmployees", {}, t), "list after Setup")[0];
    check("an employee from before is on a monthly salary", e.pay_type === "monthly" && e.day_rate === 0 && e.base_salary === 15000, e);
    check("with no second number, the usual paid holidays, and not on the roster", e.alt_phone === "" && e.paid_holidays === "" && e.kiosk_id === 0 && ok(old.call("getRoster", { month: "2026-09" }, t), "roster").people.length === 0, e);
    const d = ok(old.call("getSlip", { id: slip.slip.id }, t), "the old slip");
    check("its days off are split by kind, paid first", [d.slip.paid_off, d.slip.paid_half, d.slip.unpaid_off, d.slip.unpaid_half].join() === "1,0,2,0" && JSON.stringify(d.slip.day_marks) === "{}" && d.auto.holiday_amount === 0, d.slip);
    check("the old slip reads as it did", d.slip.pay_type === "monthly" && d.slip.event_days === 0 && d.slip.net_salary === 14000 && /Base salary +₹15,000/.test(d.text) && /Days off : 3/.test(d.text) && !/Event pay/.test(d.text), d.text);
    check("and its month counts as before", ok(old.call("listMonth", { month: "2026-09" }, t), "month").summary.finals === 1);
    ok(old.call("saveEmployee", Object.assign({}, e, { phone: "9000000002" }), t), "edit them with the new version");
    const s2 = ok(old.call("saveSlip", { employee_id: e.id, month: "2026-08", event_days: 1, event_rate: 600 }, t), "new slip").slip;
    check("a new slip for them works, with the paid holidays from Settings", s2.net_salary === 15600 && s2.paid_holidays === 1, s2);
    check("the old slip has no days block", !/Number of days/.test(d.text) && d.slip.month_days === "" && d.slip.worked_days === "", d.slip);
    check("a new slip has one", /Number of days : 31\n/.test(ok(old.call("getSlip", { id: s2.id }, t), "the new slip").text));
}

/* ================= managers, kiosks and the roster ================= */
{
    const ro = createEnv();
    ro.ctx.setupSheets();
    const pw = /Password: (\S+)/.exec(ro.alerts.pop())[1];
    const rrun = (code) => vm.runInContext(code, ro.ctx);
    const A = ro.call("login", { email: "owner@groovy.test", password: pw }).data;
    const a = (action, payload) => ro.call(action, payload, A.token);
    ok(a("saveUser", { name: "Meera", email: "meera@gbg.in", password: "secret1", role: "manager" }), "add a manager");
    const M0 = ok(ro.call("login", { email: "meera@gbg.in", password: "secret1" }), "manager login");
    const m = (action, payload) => ro.call(action, payload, M0.token);
    check("the manager's role", M0.user.role === "manager");

    // ---- kiosks ----
    const kon = ok(a("saveKiosk", { name: " Kondhwa ", open: "08:30", close: "21:30" }), "add a kiosk");
    check("the half shifts change halfway", kon.mid === "15:00" && kon.name === "Kondhwa" && kon.active === 1, kon);
    const kal = ok(a("saveKiosk", { name: "Kalyani Nagar", open: "11:30", close: "21:30" }), "add the other kiosk");
    check("11:30 to 9:30 changes at 4:30", kal.mid === "16:30", kal);
    check("times stay text in the sheet", rrun("resetReqCache_(), rows_('Kiosks')[0].open") === "08:30");
    refused(a("saveKiosk", { name: "kondhwa", open: "09:00", close: "21:00" }), "a second kiosk of that name", /already a kiosk called Kondhwa/);
    refused(a("saveKiosk", { name: "X", open: "21:30", close: "08:30" }), "closing before opening", /after opening/);
    refused(a("saveKiosk", { name: "X", open: "8.30", close: "21:30" }), "not a time", /opening time/);
    refused(a("saveKiosk", { name: "X", open: "08:30", close: "21:30", mid: "22:00" }), "changing after closing", /between opening and closing/);
    refused(a("saveKiosk", { name: "", open: "08:30", close: "21:30" }), "a kiosk without a name", /Name/);
    ok(a("saveKiosk", { id: kal.id, name: "Kalyani Nagar", open: "11:30", close: "21:30", mid: "17:00" }), "the change can be set by hand");
    ok(a("saveKiosk", { id: kal.id, name: "Kalyani Nagar", open: "11:30", close: "21:30", mid: "16:30" }), "and put back");

    // ---- the team ----
    const person = (o) => Object.assign({ designation: "Salesperson Kiosk", doj: "2024-01-12", base_salary: 15000, phone: "9876543210", address: "12 Secret Street", dob: "1998-11-03" }, o);
    const two = ok(a("saveEmployee", person({ emp_no: 2, name: "Sameer Khan", kiosk_id: kon.id, paid_holidays: "2" })), "2 offs a month");
    const three = ok(a("saveEmployee", person({ emp_no: 3, name: "Asha Khan", kiosk_id: kal.id, paid_holidays: "3" })), "3 offs a month");
    const usual = ok(a("saveEmployee", person({ emp_no: 4, name: "Zoya Shaikh", kiosk_id: kon.id })), "the usual 1");
    const joiner = ok(a("saveEmployee", person({ emp_no: 5, name: "New Joiner", doj: "2026-09-10", kiosk_id: kon.id, paid_holidays: "2" })), "joined on the 10th");
    const office = ok(a("saveEmployee", person({ emp_no: 6, name: "Office Only" })), "not on the roster");
    const ev = ok(a("saveEmployee", person({ emp_no: 7, name: "Event Person", designation: "Salesperson Event", pay_type: "event", base_salary: 0, day_rate: 900, kiosk_id: kon.id })), "paid per event day");
    check("the kiosk is kept on the profile, with its name", two.kiosk_id === kon.id && two.kiosk_name === "Kondhwa" && office.kiosk_id === 0 && office.kiosk_name === "", [two.kiosk_id, office.kiosk_id]);
    refused(a("saveEmployee", person({ emp_no: 8, name: "Nowhere", kiosk_id: 99 })), "a kiosk that isn't there", /open kiosks/);
    const { kiosk_id, ...before } = two;
    check("an app that doesn't send the kiosk leaves it alone", ok(a("saveEmployee", before), "save without it").kiosk_id === kon.id);
    check("people are counted per kiosk", ok(a("listKiosks"), "kiosks").map((k) => k.people).join() === "4,1");

    // ---- what a manager can reach: everything else is refused, whatever the app shows ----
    const allowed = ["ping", "login", "forgotPassword", "resetPassword", "bootstrap", "me", "logout", "changePassword", "getRoster", "saveRoster", "saveEvent", "deleteEvent", "load"];
    const actions = Object.keys(rrun("actions_()"));
    const reachable = actions.filter((x) => !allowed.includes(x) && m(x, { id: 1, month: "2026-09", employee_id: two.id }).code !== "FORBIDDEN");
    check("a manager is refused every other action (" + (actions.length - allowed.length) + " of them)", reachable.length === 0 && actions.length > 35, reachable);
    check("nothing was changed by trying", ok(a("listEmployees"), "list").length === 6 && ok(a("listUsers"), "logins").length === 2 && ok(a("listMonth", { month: "2026-09" }), "month").rows.every((r) => !r.slip));
    const PRIVATE = /base_salary|net_salary|day_rate|salary_days|"phone":"9|address|dob|Secret Street|15000|1998-11-03|slip_email_cc|paid_holidays/;
    const boots = m("bootstrap");
    check("a manager's settings hold nothing about pay", Object.keys(boots.data.settings).sort().join() === "business_name,currency_symbol" && !PRIVATE.test(JSON.stringify(boots)), boots);
    check("an admin's settings are all there", ok(a("bootstrap"), "bootstrap").settings.salary_days === "30");
    const seen = m("getRoster", { month: "2026-09" });
    check("the roster holds no pay, phone, address or birthday", seen.success && seen.data.people.length === 5 && !PRIVATE.test(JSON.stringify(seen)), seen.data);
    check("and exactly these fields", Object.keys(seen.data.people[0]).sort().join() === "days,emp_no,from,id,kiosk_id,name,offs,offs_own,offs_usual,to", Object.keys(seen.data.people[0]));
    check("in Emp No. order, without the one not on it", seen.data.people.map((x) => x.emp_no).join() === "2,3,4,5,7", seen.data.people);
    check("offs: their own, the usual, none per event day", seen.data.people.map((x) => x.offs).join("|") === "2|3|1|2|", seen.data.people);
    check("a joiner's month starts when they do", seen.data.people[3].from === 10 && seen.data.people[3].to === 30);

    // ---- logins and roles ----
    const meera = ok(a("listUsers"), "logins").find((u) => u.email === "meera@gbg.in");
    refused(a("saveUser", { id: A.user.id, name: "Admin", email: "owner@groovy.test", role: "manager" }), "an admin cannot demote themselves", /your own role/);
    check("an edit without a role keeps it", ok(a("saveUser", { id: meera.id, name: "Meera M", email: "meera@gbg.in" }), "rename").role === "manager");
    check("and the manager stays logged in", m("me").success);
    refused(a("saveUser", { id: meera.id, name: "Meera M", email: "meera@gbg.in", role: "boss" }), "unknown role", /Admin, Manager or Salesperson/);
    ok(a("saveUser", { id: meera.id, name: "Meera M", email: "meera@gbg.in", role: "owner" }), "make them an admin");
    check("a change of role logs them out", m("getRoster", { month: "2026-09" }).code === "AUTH_EXPIRED");
    ok(a("saveUser", { id: meera.id, name: "Meera M", email: "meera@gbg.in", role: "manager" }), "back to manager");
    check("the log says so", ok(a("listLogs", { q: "Meera M" }), "log").some((l) => /Admin → Manager/.test(l.details)));
    const M = ok(ro.call("login", { email: "meera@gbg.in", password: "secret1" }), "manager logs in again").token;
    const mg = (action, payload) => ro.call(action, payload, M);

    // ---- filling it in ----
    const F1 = "F" + kon.id, M1 = "M" + kon.id, E1 = "E" + kon.id, F2 = "F" + kal.id, M2 = "M" + kal.id, E2 = "E" + kal.id;
    const set = (who, day, v, was = "") => ({ employee_id: who.id, day, v, was });
    const save = (who, changes, month = "2026-09") => who("saveRoster", { month, changes });
    const daysOf = (data, who) => data.people.find((x) => x.id === who.id).days;
    let r = ok(save(mg, [set(two, 1, F1), set(two, 2, "O"), set(two, 3, M1), set(three, 1, M1 + "," + E2), set(three, 2, E1 + "," + M1)]), "a manager fills in dates");
    check("stored as given", JSON.stringify(daysOf(r, two)) === JSON.stringify({ 1: F1, 2: "O", 3: M1 }), daysOf(r, two));
    check("two kiosks in a day; both halves at one kiosk are the full day", JSON.stringify(daysOf(r, three)) === JSON.stringify({ 1: M1 + "," + E2, 2: F1 }), daysOf(r, three));
    check("who changed it last", r.updated_by === "Meera M" && !!r.updated_at, r);
    check("one row per person per month", rrun("resetReqCache_(), rows_('Roster').length") === 2);
    for (const [bad, why] of [["X1", "unknown shift"], ["F", "no kiosk"], ["F1,M1", "full and half"], ["M1,M2", "two mornings"], ["O,F1", "off and full"], ["M1,E1,E2", "three parts"], ["f1", "small letter"], ["F0", "kiosk 0"]])
        refused(save(mg, [set(two, 9, bad)]), "refused: " + why, /not a shift/);
    refused(save(mg, [set(two, 9, "F77")]), "refused: no such kiosk", /Kiosk not found/);
    refused(save(mg, [set(two, 31, F1)]), "refused: 31 September", /not a date/);
    refused(save(mg, [set(two, 0, F1)]), "refused: day 0", /not a date/);
    refused(save(mg, [set(two, 1.5, F1)]), "refused: day 1.5", /not a date/);
    refused(save(mg, [set(joiner, 9, F1)]), "refused: before they joined", /not employed/);
    refused(save(mg, [set(office, 9, F1)]), "refused: not on the roster", /not on the roster/);
    refused(save(mg, [set({ id: 999 }, 9, F1)]), "refused: nobody", /Employee not found/);
    refused(save(mg, []), "refused: nothing", /nothing to save/);
    refused(mg("saveRoster", { month: "2026-13", changes: [set(two, 1, F1)] }), "refused: no such month", /Choose the month/);
    refused(mg("getRoster", { month: "soon" }), "no such month to read", /Choose the month/);
    check("a refused save writes nothing, even its good dates", !save(mg, [set(two, 10, F1), set(two, 11, "X1")]).success && !daysOf(ok(mg("getRoster", { month: "2026-09" }), "read"), two)["10"]);

    // ---- two people at once ----
    ok(save(a, [set(two, 4, F1)]), "the admin fills another date");
    ok(save(mg, [set(two, 5, F1)]), "the manager, who hadn't seen it, fills a different one");
    r = ok(a("getRoster", { month: "2026-09" }), "read");
    check("both are kept", daysOf(r, two)["4"] === F1 && daysOf(r, two)["5"] === F1, daysOf(r, two));
    ok(save(a, [set(two, 5, "O", F1)]), "the admin changes the 5th");
    const clash = save(mg, [set(two, 5, E1, F1), set(two, 6, F1)]);
    check("the same date changed by someone else: refused", clash.code === "CONFLICT" && /Sameer Khan on the 5th/.test(clash.message), clash);
    r = ok(a("getRoster", { month: "2026-09" }), "read");
    check("and nothing of it is saved", daysOf(r, two)["5"] === "O" && !daysOf(r, two)["6"], daysOf(r, two));
    ok(save(mg, [set(two, 5, E1, "O"), set(two, 6, F1)]), "saved once they have seen it");
    ok(save(mg, [set(two, 6, "", F1)]), "a date can be cleared");
    check("cleared", !daysOf(ok(a("getRoster", { month: "2026-09" }), "read"), two)["6"]);

    // ---- past months, a closed kiosk, leavers ----
    ok(save(mg, [set(two, 1, F1)], "2025-01"), "a manager can fill in a past month");
    ok(a("toggleKiosk", { id: kal.id }), "close a kiosk");
    refused(save(mg, [set(three, 8, F2)]), "no new shifts at a closed kiosk", /Kalyani Nagar is closed/);
    ok(save(mg, [set(three, 1, "O", M1 + "," + E2)]), "its old shifts can still be changed");
    check("it stays on rosters that use it", ok(mg("getRoster", { month: "2026-09" }), "read").kiosks.length === 2);
    refused(a("saveEmployee", person({ emp_no: 9, name: "Late", kiosk_id: kal.id })), "nobody new at a closed kiosk", /open kiosks/);
    ok(a("saveEmployee", Object.assign({}, three, { phone: "9000000001" })), "someone already there can still be edited");
    ok(a("toggleKiosk", { id: kal.id }), "open it again");
    ok(a("setEmployeeStatus", { id: usual.id, status: "left", dol: "2026-08-20" }), "someone left in August");
    check("not on September's roster", !ok(mg("getRoster", { month: "2026-09" }), "read").people.some((x) => x.id === usual.id));
    refused(save(mg, [set(usual, 3, F1)]), "no shifts after leaving", /not employed/);
    check("on August's, up to the 20th", ok(mg("getRoster", { month: "2026-08" }), "read").people.find((x) => x.id === usual.id).to === 20);
    ok(a("setEmployeeStatus", { id: usual.id, status: "active" }), "back again");

    // ---- offs for one month ----
    refused(mg("setRosterOffs", { month: "2026-07", employee_id: two.id, offs: "5" }), "a manager cannot change paid offs", /permission/);
    r = ok(a("setRosterOffs", { month: "2026-07", employee_id: two.id, offs: "3" }), "an admin can");
    check("3 in July, 2 in other months", r.people[0].offs === 3 && r.people[0].offs_own === "3" && r.people[0].offs_usual === 2 && ok(a("getRoster", { month: "2026-06" }), "June").people[0].offs === 2, r.people[0]);
    refused(a("setRosterOffs", { month: "2026-07", employee_id: two.id, offs: "1.3" }), "whole or half offs", /whole or half/);
    refused(a("setRosterOffs", { month: "2026-07", employee_id: two.id, offs: "-1" }), "not negative", /0 or more/);
    refused(a("setRosterOffs", { month: "2026-07", employee_id: ev.id, offs: "1" }), "none per event day", /per event day/);
    d = ok(a("saveSlip", { employee_id: two.id, month: "2026-07" }), "July's slip");
    check("the slip has that month's 3 paid offs", d.slip.paid_holidays === 3 && d.slip.net_salary === 15000 && d.roster === null, d.slip);
    ok(a("setRosterOffs", { month: "2026-07", employee_id: two.id, offs: "" }), "back to the usual");

    // ---- the salary slip ----
    // a whole month for someone: full days except the dates given
    const fillMonth = (who, month, special, k = F1) => {
        const p = ok(a("getRoster", { month }), "read " + month).people.find((x) => x.id === who.id);
        const changes = [];
        for (let day = p.from; day <= p.to; day++) changes.push(set(who, day, special[day] === undefined ? k : special[day], p.days[day] || ""));
        return ok(save(mg, changes, month), "fill " + month);
    };
    const slipOf = (who, month) => ok(a("saveSlip", { employee_id: who.id, month }), "slip " + month);
    const days4 = (s) => [s.paid_off, s.paid_half, s.unpaid_off, s.unpaid_half].join();

    fillMonth(two, "2026-01", { 5: "O", 20: "O" });
    d = slipOf(two, "2026-01");
    check("2 offs of 2: nothing added or deducted", days4(d.slip) === "2,0,0,0" && d.slip.net_salary === 15000 && /Paid off +: 5th, 20th/.test(d.text), d.text);
    check("the draft says the same as the roster", d.roster && d.roster.same && d.roster.off === 2 && d.roster.blank === 0, d.roster);
    fillMonth(three, "2026-01", { 5: "O" }, F2);
    d = slipOf(three, "2026-01");
    check("1 off of 3: the other 2 are paid extra", days4(d.slip) === "1,0,0,0" && d.slip.net_salary === 16000, d.slip);
    fillMonth(two, "2026-02", { 3: "O", 9: "O", 17: "O", 25: "O" });
    d = slipOf(two, "2026-02");
    check("4 offs of 2: 2 unpaid, the last two", days4(d.slip) === "2,0,2,0" && d.slip.net_salary === 14000 && d.slip.day_marks["25"] === "unpaid" && d.slip.day_marks["3"] === "paid", d.slip);
    fillMonth(two, "2026-03", { 3: "O", 9: "O", 17: M1 });
    d = slipOf(two, "2026-03");
    check("2 offs and a half shift: half a day's pay less", days4(d.slip) === "2,0,0,1" && d.slip.net_salary === 14750 && d.slip.day_marks["17"] === "unpaid_half", d.slip);
    fillMonth(two, "2026-04", { 3: "O", 17: E1, 18: M1 });
    d = slipOf(two, "2026-04");
    check("1 off and two half shifts come to the 2 paid offs", days4(d.slip) === "1,2,0,0" && d.slip.net_salary === 15000, d.slip);
    fillMonth(two, "2026-05", { 3: M1, 4: "O", 20: "O" });
    d = slipOf(two, "2026-05");
    check("half, off, off: both offs paid, the half day unpaid", days4(d.slip) === "2,0,0,1" && d.slip.net_salary === 14750 && d.slip.day_marks["3"] === "unpaid_half", d.slip);
    fillMonth(two, "2026-06", { 3: "O", 4: "O", 10: M1 + "," + E2 });
    d = slipOf(two, "2026-06");
    check("two halves at two kiosks are a full day", days4(d.slip) === "2,0,0,0" && d.slip.net_salary === 15000, d.slip);

    // half a day at each kiosk: on the same day a full day, on different days half a day off each time
    fillMonth(two, "2025-10", { 2: M1 + "," + E2, 9: M2 + "," + E1, 16: M1 + "," + E2, 5: "O", 20: "O" });
    d = slipOf(two, "2025-10");
    check("three split days cost nothing", days4(d.slip) === "2,0,0,0" && d.slip.net_salary === 15000 && d.slip.worked_days === 29, d.slip);
    fillMonth(two, "2025-11", { 4: M1, 11: E2, 5: "O", 20: "O" });
    d = slipOf(two, "2025-11");
    check("a half at one kiosk, another day a half at the other: two half days", days4(d.slip) === "2,0,0,2" && d.slip.net_salary === 14500 && d.slip.day_marks["4"] === "unpaid_half" && d.slip.day_marks["11"] === "unpaid_half", d.slip);
    const oct = ok(mg("getRoster", { month: "2025-10" }), "October").people.find((x) => x.id === two.id).days;
    check("split days come back as they were given", oct["2"] === M1 + "," + E2 && oct["9"] === M2 + "," + E1, oct);

    // not every date filled in → the draft is exactly what it always was
    const plain = ok(a("saveSlip", { employee_id: office.id, month: "2026-09" }), "a slip with no roster at all").slip;
    d = slipOf(three, "2026-09");
    check("a half-made roster doesn't touch the draft", days4(d.slip) === "3,0,0,0" && JSON.stringify(d.slip.day_marks) === "{}" && d.slip.net_salary === 15000 && d.roster.blank > 20 && !d.roster.same, d.slip);
    check("nor does having none", plain.paid_off === 1 && plain.net_salary === 15000);
    check("days off sent by the app win over the roster", days4(ok(a("saveSlip", { employee_id: three.id, month: "2026-08", paid_off: 2, paid_half: 0, unpaid_off: 0, unpaid_half: 0 }), "explicit").slip) === "2,0,0,0");

    // Fill from roster, by hand
    fillMonth(three, "2026-09", { 2: "O", 9: "O", 16: "O", 23: "O" }, F2);
    ok(a("saveSlip", { id: d.slip.id, event_days: 0, event_rate: 600, day_marks: { 4: "event", 9: "event", 30: "paid" }, items: [{ kind: "earning", category: "Bonus", label: "Diwali", amount: 500 }], notes: "keep me" }), "an edited draft with two event dates");
    const filled = a("fillSlipFromRoster", { id: d.slip.id });
    d = ok(filled, "fill it from the roster");
    check("the 9th is off and an event, the 4th an event as well as a full day, and that is said", /Event as well as a full day at the kiosk: 4th\./.test(filled.message) && d.slip.day_marks["9"] === "unpaid+event" && d.slip.day_marks["4"] === "event" && d.slip.event_days === 2, [filled.message, d.slip.day_marks]);
    check("the roster's 4 days off: 3 paid, the one at the event unpaid", days4(d.slip) === "3,0,1,0" && d.slip.day_marks["2"] === "paid" && d.slip.day_marks["30"] === undefined, d.slip);
    check("base, lines, events and note stay", d.slip.net_salary === 15000 - 500 + 500 + 1200 && d.slip.notes === "keep me" && d.items.some((i) => i.label === "Diwali"), d.slip);
    check("then it says the same as the roster", d.roster.same, d.roster);
    ok(save(mg, [set(three, 27, "O", F2)]), "another off after the draft");
    d = ok(a("getSlip", { id: d.slip.id }), "the draft");
    check("the draft shows it differs; it doesn't change by itself", !d.roster.same && d.roster.off === 4 && d.roster.event === 2 && d.slip.net_salary === 16200, d.roster);
    d = ok(a("fillSlipFromRoster", { id: d.slip.id }), "fill again");
    check("the 4th off is unpaid, and the day at the event", days4(d.slip) === "3,0,2,0" && d.slip.day_marks["27"] === "unpaid" && d.slip.day_marks["9"] === "unpaid+event" && d.slip.net_salary === 15700, d.slip);
    ok(a("setRosterOffs", { month: "2026-09", employee_id: three.id, offs: "4" }), "the owner gives 4 paid offs this month");
    d = ok(a("fillSlipFromRoster", { id: d.slip.id }), "fill again");
    check("now all 4 are paid, the day at the event still not", days4(d.slip) === "4,0,1,0" && d.slip.paid_holidays === 4 && d.slip.net_salary === 16200, d.slip);
    // an event amount typed over the worked-out one stays
    ok(a("saveSlip", { id: d.slip.id, event_amount: 1000 }), "type over the event pay");
    d = ok(a("fillSlipFromRoster", { id: d.slip.id }), "fill again");
    check("typed event pay stays", d.items.find((i) => i.category === "Event pay").amount === 1000, d.items);
    ok(a("finalizeSlip", { id: d.slip.id }), "finalize");
    refused(a("fillSlipFromRoster", { id: d.slip.id }), "a final slip is not filled", /final/);
    ok(save(mg, [set(three, 28, "O", F2)]), "the roster can still change");
    const fin = ok(a("getSlip", { id: d.slip.id }), "the final slip");
    check("the final slip doesn't", fin.slip.net_salary === d.slip.net_salary && fin.roster === null, fin.slip);
    refused(a("fillSlipFromRoster", { id: plain.id }), "no roster to fill from", /no roster/);

    // a joiner, and Prepare drafts for everyone at once
    fillMonth(joiner, "2026-09", { 12: "O", 20: "O" });
    ok(a("prepareMonth", { month: "2026-09" }), "prepare everyone else");
    const sep = ok(a("listMonth", { month: "2026-09" }), "September").rows;
    const jd = ok(a("getSlip", { id: sep.find((x) => x.employee.id === joiner.id).slip.id }), "the joiner's slip");
    check("a joiner's complete roster is the days they were here", days4(jd.slip) === "2,0,0,0" && jd.slip.month_days === 21 && jd.slip.worked_days === 19 && jd.slip.net_salary === 15000, jd.slip);
    const sd = ok(a("getSlip", { id: sep.find((x) => x.employee.id === two.id).slip.id }), "the one half filled in");
    check("prepared as always when dates are missing", days4(sd.slip) === "2,0,0,0" && sd.roster.blank > 0 && JSON.stringify(sd.slip.day_marks) === "{}", sd.slip);
    check("per event day: no slip, as before", sep.find((x) => x.employee.id === ev.id).slip === null);
    ok(save(mg, [set(ev, 3, F1)]), "they can be on the roster");
    const es = ok(a("saveSlip", { employee_id: ev.id, month: "2026-09", event_days: 2 }), "their slip");
    check("their slip is their event days alone", es.slip.net_salary === 1800 && es.roster === null, es.slip);

    // ---- deleting, resetting, the manager's own password ----
    const gone = ok(a("saveEmployee", person({ emp_no: 20, name: "Short Stay", kiosk_id: kon.id })), "someone new");
    ok(save(mg, [set(gone, 1, F1)]), "with a shift");
    ok(a("deleteEmployee", { id: gone.id }), "deleted");
    check("their roster goes with them, so a new person never inherits it", rrun("resetReqCache_(), rows_('Roster').filter((x) => x.employee_id === " + gone.id + ").length") === 0);
    ok(mg("changePassword", { current_password: "secret1", new_password: "secret2" }), "a manager changes their own password");
    const before2 = rrun("resetReqCache_(), [rows_('Kiosks').length, rows_('Users').length].join()");
    rrun("resetAllData_()");
    check("a reset clears the roster, keeps kiosks and logins", rrun("resetReqCache_(), rows_('Roster').length") === 0 && rrun("resetReqCache_(), [rows_('Kiosks').length, rows_('Users').length].join()") === before2, before2);
}

/* ================= an event instead of the kiosk ================= */
{
    const ew = createEnv();
    ew.ctx.setupSheets();
    const pw = /Password: (\S+)/.exec(ew.alerts.pop())[1];
    const erun = (code) => vm.runInContext(code, ew.ctx);
    const A = ew.call("login", { email: "owner@groovy.test", password: pw }).data.token;
    const a = (action, payload) => ew.call(action, payload, A);
    ok(a("saveUser", { name: "Meera", email: "m@x.in", password: "secret1", role: "manager" }), "add a manager");
    const M = ew.call("login", { email: "m@x.in", password: "secret1" }).data.token;
    const m = (action, payload) => ew.call(action, payload, M);
    const k1 = ok(a("saveKiosk", { name: "One", open: "08:30", close: "21:30" }), "kiosk").id;
    const k2 = ok(a("saveKiosk", { name: "Two", open: "11:30", close: "21:30" }), "kiosk").id;
    const person = (o) => Object.assign({ designation: "Salesperson Kiosk", doj: "2024-01-12", base_salary: 15000, kiosk_id: k1 }, o);
    const sam = ok(a("saveEmployee", person({ emp_no: 1, name: "Sameer Khan", paid_holidays: "2", day_rate: 800 })), "2 offs, 800 an event day");
    const norate = ok(a("saveEmployee", person({ emp_no: 2, name: "No Rate", paid_holidays: "1" })), "nobody said what an event pays");
    const ev = ok(a("saveEmployee", person({ emp_no: 3, name: "Event Person", designation: "Salesperson Event", base_salary: 0, pay_type: "event", day_rate: 900 })), "paid per event day");
    const F = "F" + k1, M1 = "M" + k1, E1 = "E" + k1;
    const has = (d, s) => d.text.split("\n").indexOf(s) >= 0;
    const days4 = (s) => [s.paid_off, s.paid_half, s.unpaid_off, s.unpaid_half].join();
    const read = (month, who, token) => ew.call("getRoster", { month, ev: 1 }, token || A).data.people.find((x) => x.id === who.id);
    const fill = (who, month, special, by) => {
        const p = read(month, who);
        const changes = [];
        for (let day = p.from; day <= p.to; day++) {
            const v = special[day] === undefined ? F : special[day];
            if ((p.days[day] || "") !== v) changes.push({ employee_id: who.id, day, v, was: p.days[day] || "" });
        }
        return changes.length ? ok((by || a)("saveRoster", { month, changes, ev: 1 }), "fill " + month) : null;
    };
    const slipOf = (who, month) => ok(a("saveSlip", { employee_id: who.id, month }), "slip " + month);

    // ---- the owner's example, from the roster and by hand: offs on the 12th and 19th, an event on the 5th ----
    fill(sam, "2026-09", { 5: "V", 12: "O", 19: "O" }, m);
    let d = slipOf(sam, "2026-09");
    check("event instead of the kiosk, no off left: a day's salary less, the event more", days4(d.slip) === "2,0,1,0" && d.slip.event_days === 1 && d.slip.net_salary === 15300, d.slip);
    check("the offs are the paid ones, the event day the unpaid one", JSON.stringify(d.slip.day_marks) === JSON.stringify({ 5: "unpaid+event", 12: "paid", 19: "paid" }), d.slip.day_marks);
    check("the slip prints the date under both", has(d, "Days off       : 3 (2 paid holidays, 1 unpaid)") && has(d, "Paid off       : 12th, 19th") && has(d, "Unpaid off     : 5th") && has(d, "Event days     : 5th") && has(d, "Worked days    : 27") && has(d, "Paid days      : 29 (30 - 1 unpaid)") && /Event pay \(1 day × ₹800\) +₹800/.test(d.text) && /Unpaid leave \(1 day\) +₹500/.test(d.text) && /NET SALARY +₹15,300/.test(d.text), d.text);
    check("it says the same as the roster", d.roster.same && d.roster.off === 2 && d.roster.event === 1, d.roster);
    fill(sam, "2026-08", { 5: "V" });
    d = slipOf(sam, "2026-08");
    check("with an off left it is a paid one: nothing deducted, the other off paid extra", days4(d.slip) === "1,0,0,0" && d.slip.net_salary === 15000 + 500 + 800 && d.slip.day_marks["5"] === "paid+event", d.slip);
    fill(sam, "2026-07", { 5: "V", 6: "V", 7: "V" });
    d = slipOf(sam, "2026-07");
    check("three days at an event, 2 paid offs", days4(d.slip) === "2,0,1,0" && d.slip.net_salary === 15000 - 500 + 2400, d.slip);
    // half the day at the kiosk
    fill(sam, "2026-06", { 5: M1 + ",V", 12: "O", 19: "O" });
    d = slipOf(sam, "2026-06");
    check("half at the kiosk and an event, no off left: half a day less, the whole event rate", days4(d.slip) === "2,0,0,1" && d.slip.event_days === 1 && d.slip.net_salary === 15000 - 250 + 800 && d.slip.day_marks["5"] === "unpaid_half+event" && has(d, "Unpaid ½ off   : 5th") && has(d, "Event days     : 5th"), d.text);
    fill(sam, "2026-05", { 5: E1 + ",V", 12: "O" });
    d = slipOf(sam, "2026-05");
    check("…with an off left: half of it is used, the other half paid extra", days4(d.slip) === "1,1,0,0" && d.slip.net_salary === 15000 + 250 + 800, d.slip);
    fill(sam, "2026-04", {});
    d = slipOf(sam, "2026-04");
    check("nobody away: as before", d.slip.event_days === 0 && d.slip.net_salary === 16000, d.slip);
    // by hand, on the slip's calendar
    d = ok(a("saveSlip", { id: d.slip.id, day_marks: { 5: "unpaid+event", 12: "paid", 19: "paid" } }), "by hand");
    check("marked by hand it is the same", d.slip.net_salary === 15300 && d.slip.event_days === 1 && days4(d.slip) === "2,0,1,0", d.slip);
    d = ok(a("saveSlip", { id: d.slip.id, day_marks: { 5: "paid+event", 12: "paid", 19: "unpaid" } }), "another one unpaid");
    check("which off is unpaid never changes the pay", d.slip.net_salary === 15300, d.slip);
    d = ok(a("saveSlip", { id: d.slip.id, day_marks: { 5: "event", 12: "paid", 19: "paid" } }), "as well as the kiosk");
    check("an event as well as a full day takes no off, as always", d.slip.net_salary === 15800 && days4(d.slip) === "2,0,0,0", d.slip);
    refused(a("saveSlip", { id: d.slip.id, day_marks: { 5: "unpaid+event", 12: "paid" } }), "the rules are the same: paid ones first", /Use the paid holidays first/);
    refused(a("saveSlip", { id: d.slip.id, day_marks: { 5: "paid+event", 12: "paid", 19: "paid" } }), "and no more paid than there are", /can't be more than/);
    d = ok(a("saveSlip", { id: d.slip.id, day_marks: { 5: "paid+event", 12: "paid", 19: "event+paid", 20: "paid+lunch", 21: "+event" } }), "odd marks");
    check("a mark that makes no sense is dropped", JSON.stringify(Object.keys(d.slip.day_marks)) === '["5","12"]', d.slip.day_marks);
    // the full day at the kiosk, and an event as well, from the roster
    fill(sam, "2025-12", { 5: F + ",V", 12: "O" }, m);
    d = slipOf(sam, "2025-12");
    check("a full day and an event on the roster: no off used, the event paid on top", d.slip.day_marks["5"] === "event" && d.slip.day_marks["12"] === "paid" && d.slip.event_days === 1 && days4(d.slip) === "1,0,0,0" && d.slip.net_salary === 15000 + 500 + 800, d.slip);
    check("…printed as an event day, and the same as the roster", has(d, "Event days     : 5th") && has(d, "Paid off       : 12th") && /Event pay \(1 day × ₹800\) +₹800/.test(d.text) && d.roster.same && d.roster.event === 1 && d.roster.off === 1, [d.text, d.roster]);
    const refill = a("fillSlipFromRoster", { id: d.slip.id });
    check("filling from the roster gives the same, and says so", refill.success && refill.data.slip.net_salary === 16300 && refill.data.slip.day_marks["5"] === "event" && /Event as well as a full day at the kiosk: 5th\./.test(refill.message), [refill.message, refill.data && refill.data.slip]);

    // ---- filling a draft ----
    fill(sam, "2026-03", { 5: "O", 12: "O", 19: "O" });
    d = slipOf(sam, "2026-03");
    d = ok(a("saveSlip", { id: d.slip.id, day_marks: { 5: "event", 12: "paid", 19: "paid" } }), "the 5th marked as an event only");
    check("(before: the day at the kiosk counted as worked)", d.slip.net_salary === 15800, d.slip);
    d = ok(a("fillSlipFromRoster", { id: d.slip.id }), "fill");
    check("an off on the roster that the slip has as an event is both — it used to pay a day too much", d.slip.net_salary === 15300 && d.slip.day_marks["5"] === "unpaid+event", d.slip);
    d = ok(a("saveSlip", { id: d.slip.id, day_marks: { 5: "paid+event", 12: "unpaid", 19: "paid" } }), "the owner makes the 12th the unpaid one");
    check("choosing another unpaid one still says the same as the roster", d.roster.same && d.slip.net_salary === 15300, d.roster);
    const mar = d.slip.id;
    let f = a("fillSlipFromRoster", { id: mar });
    check("filling again goes back to the usual order", f.data.slip.day_marks["5"] === "unpaid+event" && f.data.slip.day_marks["12"] === "paid", f.data.slip.day_marks);
    // typed event days against dates
    fill(sam, "2026-02", { 5: "V", 12: "O" });
    d = slipOf(sam, "2026-02");
    d = ok(a("saveSlip", { id: d.slip.id, day_marks: {}, paid_off: 2, paid_half: 0, unpaid_off: 0, unpaid_half: 0, event_days: 3, event_amount: 5000 }), "typed: 3 event days for 5,000");
    f = a("fillSlipFromRoster", { id: d.slip.id });
    check("typed event days give way to the dates, which is said; the amount is worked out again", f.data.slip.event_days === 1 && /Event days are now 1, counted from the dates \(it was 3\)/.test(f.message) && f.data.items.find((i) => i.category === "Event pay").amount === 800, [f.message, f.data.items]);
    d = ok(a("saveSlip", { id: d.slip.id, event_amount: 1000 }), "type over the one event's pay");
    f = a("fillSlipFromRoster", { id: d.slip.id });
    check("the same number of event days: an amount typed over stays", f.data.items.find((i) => i.category === "Event pay").amount === 1000, f.data.items);
    // a roster with no events leaves typed event days alone
    fill(sam, "2026-01", { 12: "O" });
    d = slipOf(sam, "2026-01");
    d = ok(a("saveSlip", { id: d.slip.id, event_days: 2 }), "2 event days typed");
    f = a("fillSlipFromRoster", { id: d.slip.id });
    check("no events on the roster: typed event days stay", f.data.slip.event_days === 2 && f.data.slip.net_salary === 15000 + 500 + 1600, f.data.slip);

    // ---- nobody has said what an event day pays ----
    fill(norate, "2026-09", { 5: "V", 12: "O" });
    ok(a("prepareMonth", { month: "2026-09" }), "Prepare drafts isn't stopped by one missing rate");
    const rows = ok(a("listMonth", { month: "2026-09" }), "September").rows;
    let nr = ok(a("getSlip", { id: rows.find((x) => x.employee.id === norate.id).slip.id }), "the one without a rate");
    check("drafted with the event at nothing", nr.slip.event_days === 1 && nr.slip.net_salary === 14500 && nr.items.find((i) => i.category === "Event pay").amount === 0, nr.slip);
    refused(a("finalizeSlip", { id: nr.slip.id }), "it can't be finalized without a rate", /Enter the rate for an event day: this slip has 1 event day/);
    refused(a("saveSlip", { id: nr.slip.id, notes: "x" }), "nor saved as if it were right", /Enter the rate/);
    nr = ok(a("saveSlip", { id: nr.slip.id, event_rate: 700 }), "with a rate");
    check("with the rate it is right", nr.slip.net_salary === 15200, nr.slip);
    ok(a("finalizeSlip", { id: nr.slip.id }), "and can be finalized");
    fill(norate, "2026-08", { 5: "V" });
    nr = slipOf(norate, "2026-08");
    check("one slip by itself too", nr.slip.event_days === 1 && nr.items.find((i) => i.category === "Event pay").amount === 0);
    f = a("fillSlipFromRoster", { id: nr.slip.id });
    check("filling says to enter it", /Enter the rate for an event day/.test(f.message) && f.success, f.message);
    nr = ok(a("saveSlip", { id: nr.slip.id, event_amount: 900 }), "or with the amount typed");
    ok(a("finalizeSlip", { id: nr.slip.id }), "an amount will do");

    // ---- final slips, joiners and leavers, per event day ----
    const sepId = rows.find((x) => x.employee.id === sam.id).slip.id;
    ok(a("finalizeSlip", { id: sepId }), "finalize");
    fill(sam, "2026-09", { 5: F, 12: "O", 19: "O" });
    d = ok(a("getSlip", { id: sepId }), "the final slip");
    check("a final slip never moves", d.slip.net_salary === 15300 && has(d, "Event days     : 5th") && d.roster === null, d.slip);
    const joiner = ok(a("saveEmployee", person({ emp_no: 5, name: "New Joiner", doj: "2026-09-10", paid_holidays: "1", day_rate: 800 })), "joined on the 10th");
    fill(joiner, "2026-09", { 12: "V", 20: "V" });
    d = slipOf(joiner, "2026-09");
    check("a joiner", days4(d.slip) === "1,0,1,0" && d.slip.event_days === 2 && d.slip.month_days === 21 && d.slip.net_salary === 15000 - 500 + 1600, d.slip);
    refused(a("saveRoster", { month: "2026-09", changes: [{ employee_id: joiner.id, day: 5, v: "V", was: "" }], ev: 1 }), "no event before they joined", /not employed/);
    fill(ev, "2026-09", { 5: "V" });
    d = ok(a("saveSlip", { employee_id: ev.id, month: "2026-09", event_days: 2, day_marks: { 5: "unpaid+event", 6: "event", 7: "unpaid" } }), "paid per event day");
    check("per event day: their events, and never an off", d.slip.event_days === 2 && d.slip.days_off === 0 && JSON.stringify(d.slip.day_marks) === '{"5":"event","6":"event"}' && d.slip.net_salary === 1800, d.slip);

    // ---- the roster itself ----
    const set = (day, v, was, extra) => a("saveRoster", Object.assign({ month: "2026-12", changes: [{ employee_id: sam.id, day, v, was: was || "" }] }, extra || { ev: 1 }));
    ["V,V", "O,V", "V," + M1, "V," + F, "V0", M1 + ",E" + k2 + ",V", M1 + "," + E1 + ",V", "v"].forEach((v) => refused(set(1, v), "not a shift: " + v, /not a shift/));
    ok(set(1, "V"), "an event"); ok(set(2, M1 + ",V"), "a morning and an event"); ok(set(3, "O"), "an off");
    check("stored and read back", JSON.stringify(read("2026-12", sam).days) === JSON.stringify({ 1: "V", 2: M1 + ",V", 3: "O" }), read("2026-12", sam).days);
    const oldApp = ew.call("getRoster", { month: "2026-12" }, A).data.people.find((x) => x.id === sam.id).days;
    check("an app from before this is sent what it can read", JSON.stringify(oldApp) === JSON.stringify({ 1: "O", 2: M1, 3: "O" }), oldApp);
    const clash = set(1, F, "O", {});
    check("and can't overwrite an event it can't see", clash.code === "CONFLICT" && read("2026-12", sam).days["1"] === "V", clash);
    check("but can still change other dates", set(4, F, "", {}).success && read("2026-12", sam).days["4"] === F);
    ok(m("saveRoster", { month: "2026-12", changes: [{ employee_id: sam.id, day: 5, v: "V", was: "" }], ev: 1 }), "a manager marks an event");
    check("a manager sees the event and nothing about its pay", read("2026-12", sam, M).days["5"] === "V" && !/800|day_rate|event_rate|salary/.test(JSON.stringify(ew.call("getRoster", { month: "2026-12", ev: 1 }, M))));
    ok(m("saveRoster", { month: "2026-12", changes: [{ employee_id: sam.id, day: 8, v: F + ",V", was: "" }], ev: 1 }), "a manager marks a full day and an event");
    check("stored as it was given", read("2026-12", sam, M).days["8"] === F + ",V", read("2026-12", sam, M).days);
    const oldFull = ew.call("getRoster", { month: "2026-12" }, A).data.people.find((x) => x.id === sam.id).days["8"];
    check("an app from before events sees the full day", oldFull === F, oldFull);
    const clashFull = set(8, M1, F, {});
    check("and can't overwrite it unseen", clashFull.code === "CONFLICT" && read("2026-12", sam).days["8"] === F + ",V", clashFull);
    ok(a("toggleKiosk", { id: k1 }), "close the kiosk");
    ok(set(6, "V"), "an event needs no kiosk"); refused(set(7, M1 + ",V"), "half a day at a closed one does", /closed/);

    // ---- events with a name, a place and dates; people paid per event day are on the roster without a kiosk ----
    ok(a("toggleKiosk", { id: k1 }), "open the kiosk again");
    const solo = ok(a("saveEmployee", person({ emp_no: 9, name: "Ravi Event", designation: "Salesperson Event", base_salary: 0, pay_type: "event", day_rate: 1000, kiosk_id: 0 })), "paid per event day, no kiosk");
    const OCT = "2026-10";
    const roster2 = (token) => ew.call("getRoster", { month: OCT, ev: 2 }, token || A).data;
    check("paid per event day: on the roster without a kiosk, for an app that names events", roster2().people.some((x) => x.id === solo.id && x.offs === null) && !ew.call("getRoster", { month: OCT, ev: 1 }, A).data.people.some((x) => x.id === solo.id));
    refused(m("saveEvent", { name: "", place: "Mall", from: "2026-10-10" }), "an event needs a name", /name/);
    refused(m("saveEvent", { name: "Expo", place: "", from: "2026-10-10" }), "and a place", /where it is/);
    refused(m("saveEvent", { name: "Expo", place: "Mall", from: "2026-10-12", to: "2026-10-10" }), "and its days the right way round", /before the first/);
    refused(m("saveEvent", { name: "Expo", place: "Mall", from: "2026-10-1" }), "and real dates", /first day/);
    const expo = ok(m("saveEvent", { name: "Phoenix Expo", place: "Phoenix Mall, Viman Nagar", from: "2026-10-10", to: "2026-10-12", time: "11 AM – 10 PM", month: OCT, ev: 2 }), "a manager adds an event").event;
    const wed = ok(m("saveEvent", { name: "Wedding KP", place: "Koregaon Park", from: "2026-10-11", month: OCT, ev: 2 }), "and another on one of its days");
    check("a one-day event ends the day it starts; the reply has the month with both", wed.event.to === "2026-10-11" && wed.roster.events.map((x) => x.name).join() === "Phoenix Expo,Wedding KP", wed);
    check("an app that can't name events isn't sent them", ew.call("getRoster", { month: OCT, ev: 1 }, A).data.events === undefined);
    check("nor is a month without them", ew.call("getRoster", { month: "2026-08", ev: 2 }, A).data.events.length === 0);
    const X = expo.id, W = wed.event.id;
    const put = (who, day, v, was, lvl) => a("saveRoster", { month: OCT, changes: [{ employee_id: who.id, day, v, was: was || "" }], ev: lvl === undefined ? 2 : lvl });
    ok(put(solo, 10, "V" + X), "Ravi at the expo on the 10th");
    ok(put(solo, 11, "V" + W), "and at the wedding on the 11th");
    refused(put(solo, 13, "V" + X), "not on a day the expo isn't on", /Phoenix Expo is on 10–12 October 2026, not on the 13th/);
    refused(put(solo, 12, "V999"), "not at an event there isn't", /Event not found/);
    ok(put(sam, 11, F + ",V" + X), "Sameer: a full day at the kiosk, then the expo");
    ok(put(sam, 12, "V" + X), "and the expo instead of the kiosk");
    let rs = roster2();
    const daysOf = (who) => rs.people.find((x) => x.id === who.id).days;
    check("stored with the event's id", daysOf(solo)["10"] === "V" + X && daysOf(solo)["11"] === "V" + W && daysOf(sam)["11"] === F + ",V" + X && daysOf(sam)["12"] === "V" + X, [daysOf(solo), daysOf(sam)]);
    const old1 = ew.call("getRoster", { month: OCT, ev: 1 }, A).data.people.find((x) => x.id === sam.id).days;
    check("an app from before names sees a plain event", old1["11"] === F + ",V" && old1["12"] === "V", old1);
    ok(put(sam, 12, M1 + ",V", "V", 1), "that app makes the 12th a morning and the event");
    rs = roster2();
    check("…and the date keeps its event", daysOf(sam)["12"] === M1 + ",V" + X, daysOf(sam));
    check("and one from before events can't overwrite it", put(sam, 12, F, M1, 0).code === "CONFLICT");
    ok(put(solo, 11, "V" + X, "V" + W), "Ravi moves from the wedding to the expo");
    check("a manager sees the events and nothing about pay", !/1000|800|day_rate|salary/.test(JSON.stringify(roster2(M))) && roster2(M).events.length === 2);
    // an event in use
    refused(m("deleteEvent", { id: X }), "an event someone is at can't be deleted", /Ravi Event on 10th October.*Take them off it first/);
    refused(m("saveEvent", { id: X, name: "Phoenix Expo", place: "Phoenix Mall", from: "2026-10-11", to: "2026-10-12" }), "nor lose a day someone is at", /on a date it would no longer have/);
    ok(m("saveEvent", { id: X, name: "Phoenix Expo", place: "Phoenix Mall", from: "2026-10-09", to: "2026-10-12" }), "a day more is fine");
    const del = ok(m("deleteEvent", { id: W, month: OCT, ev: 2 }), "the wedding, now empty, can go");
    check("and is gone from the month", del.roster.events.map((x) => x.id).join() === String(X), del.roster.events);
    // pay: kiosk staff as before, whichever event
    fill(sam, OCT, { 11: F + ",V", 12: M1 + ",V" });
    d = slipOf(sam, OCT);
    check("Sameer: the full day + event takes no off, the morning + event half of one; both events paid", d.slip.event_days === 2 && d.slip.day_marks["11"] === "event" && d.slip.day_marks["12"] === "paid_half+event" && d.slip.net_salary === 15000 + 750 + 1600 && has(d, "Event days     : 11th, 12th"), [d.slip, d.text]);
    // the slip of someone paid per event day, from the roster
    let oct = ok(a("listMonth", { month: OCT }), "October");
    const ravi = () => oct.rows.find((x) => x.employee.id === solo.id);
    const other = () => oct.rows.find((x) => x.employee.id === ev.id);
    check("with days on the roster they are due a slip; without, on call", ravi().employee.roster_event_days === 2 && other().employee.roster_event_days === 0 && oct.summary.on_call === 1, [ravi(), other(), oct.summary]);
    ok(a("prepareMonth", { month: OCT }), "Prepare drafts");
    oct = ok(a("listMonth", { month: OCT }), "October again");
    check("…makes Ravi's, and not the other one's", ravi().slip && ravi().slip.event_days === 2 && ravi().slip.net_salary === 2000 && other().slip === null, [ravi(), other()]);
    let rv = ok(a("getSlip", { id: ravi().slip.id }), "Ravi's slip");
    check("his dates are on it, and it says the same as the roster", JSON.stringify(rv.slip.day_marks) === '{"10":"event","11":"event"}' && rv.roster.same && rv.roster.event === 2 && has(rv, "Event days     : 10th, 11th"), [rv.slip, rv.roster]);
    ok(put(solo, 9, "V" + X), "the roster gets one more day");
    rv = ok(a("getSlip", { id: ravi().slip.id }), "again");
    check("the slip says it no longer matches", !rv.roster.same && rv.roster.event === 3, rv.roster);
    rv = a("fillSlipFromRoster", { id: ravi().slip.id });
    check("filling takes the event days again", rv.success && rv.data.slip.event_days === 3 && rv.data.slip.net_salary === 3000 && /Event days taken from the roster/.test(rv.message), [rv.message, rv.data && rv.data.slip]);
}

/* ================= salespeople: their own roster, slips and details ================= */
{
    const sp = createEnv();
    sp.ctx.setupSheets();
    const pw = /Password: (\S+)/.exec(sp.alerts.pop())[1];
    const srun = (code) => vm.runInContext(code, sp.ctx);
    sp.ctx.seedDemo();
    sp.alerts.length = 0;
    const A = ok(sp.call("login", { email: "owner@groovy.test", password: pw }), "admin login").token;
    const a = (action, payload) => sp.call(action, payload, A);
    const emps = ok(a("listEmployees"), "employees");
    const by = (n) => emps.find((e) => e.emp_no === n);
    const sameer = by(2), ayesha = by(4), imran = by(1), rahul = by(5);

    // ---- the login: an admin makes it, for one employee ----
    refused(a("saveUser", { name: "Sameer", email: "sameer@x.in", password: "secret1", role: "salesperson" }), "a salesperson's login needs the employee", /Choose the employee/);
    refused(a("saveUser", { name: "Sameer", email: "sameer@x.in", password: "secret1", role: "salesperson", employee_id: 999 }), "an employee who isn't there", /Employee not found/);
    const sl = ok(a("saveUser", { name: "Sameer Khan", email: "sameer@x.in", password: "secret1", role: "salesperson", employee_id: sameer.id }), "add Sameer's login");
    check("linked to him", sl.role === "salesperson" && sl.employee_id === sameer.id, sl);
    refused(a("saveUser", { name: "Sameer 2", email: "sameer2@x.in", password: "secret1", role: "salesperson", employee_id: sameer.id }), "one login per employee", /already has a login \(sameer@x\.in\)/);
    ok(a("saveUser", { name: "Ayesha Pathan", email: "ayesha@x.in", password: "secret1", role: "salesperson", employee_id: ayesha.id }), "add Ayesha's login");
    const mgr = ok(a("saveUser", { name: "Meera", email: "meera@x.in", password: "secret1", role: "manager", employee_id: rahul.id }), "a manager");
    check("a manager's login is nobody's, whatever is sent", mgr.employee_id === 0, mgr);
    const Mg = ok(sp.call("login", { email: "meera@x.in", password: "secret1" }), "manager login").token;
    check("a manager can't add a login", sp.call("saveUser", { name: "R", email: "r@x.in", password: "secret1", role: "salesperson", employee_id: rahul.id }, Mg).code === "FORBIDDEN");
    const logins = ok(a("listUsers"), "logins");
    check("the logins say whose", logins.find((u) => u.email === "sameer@x.in").employee.name === "Sameer Khan" && logins.find((u) => u.email === "meera@x.in").employee === undefined, logins);
    check("the log says whose", ok(a("listLogs", { q: "Salesperson" }), "log").some((l) => /Sameer Khan — Salesperson \(Sameer Khan\)/.test(l.details)));

    const S = ok(sp.call("login", { email: "sameer@x.in", password: "secret1" }), "Sameer logs in");
    check("as a salesperson, for himself", S.user.role === "salesperson" && S.user.employee_id === sameer.id, S.user);
    const s = (action, payload) => sp.call(action, payload, S.token);
    const boot = ok(s("bootstrap"), "bootstrap");
    check("his settings: the company's name and money sign only", Object.keys(boot.settings).sort().join() === "business_name,currency_symbol", boot.settings);

    // ---- everything not his own is refused, whatever the app shows ----
    const allowed = ["ping", "login", "forgotPassword", "resetPassword", "bootstrap", "me", "logout", "changePassword", "load", "myRoster", "mySlips", "mySlip", "mySlipPdf", "myDetails"];
    const actions = Object.keys(srun("actions_()"));
    const reachable = actions.filter((x) => !allowed.includes(x) && s(x, { id: 1, month: "2026-09", employee_id: imran.id }).code !== "FORBIDDEN");
    check("a salesperson is refused every other action (" + (actions.length - allowed.length) + " of them)", reachable.length === 0 && actions.length > 40, reachable);
    check("and admins and managers are refused a salesperson's own", ["myRoster", "mySlips", "mySlip", "mySlipPdf", "myDetails"].every((x) => a(x, { month: "2026-09", id: 1 }).code === "FORBIDDEN" && sp.call(x, { month: "2026-09", id: 1 }, Mg).code === "FORBIDDEN"));

    // ---- his month ----
    const now = srun("todayStr_().slice(0, 7)");
    const R = ok(a("getRoster", { month: now, ev: 2 }), "the roster");
    const expo = R.events.find((x) => x.name === "Phoenix Expo");
    const kon = R.kiosks.find((k) => k.name === "Kondhwa");
    // Sameer at the expo on the 6th as well, after his day at the kiosk, so Ayesha has company there
    ok(a("saveRoster", { month: now, ev: 2, changes: [{ employee_id: sameer.id, day: 6, v: "F" + kon.id + ",V" + expo.id, was: R.people.find((p) => p.id === sameer.id).days["6"] || "" }] }), "Sameer at the expo on the 6th");
    const mine = ok(s("myRoster", { month: now }), "Sameer's month");
    check("exactly these", Object.keys(mine).sort().join() === "days,events,kiosks,me,month,today,updated_at,with", Object.keys(mine));
    check("his own dates, with the event named, and his paid offs", mine.me.id === sameer.id && mine.me.days["6"] === "F" + kon.id + ",V" + expo.id && mine.me.days["8"] === "O" && mine.me.offs === 2 && Object.keys(mine.me).sort().join() === "days,emp_no,from,id,kiosk_id,name,offs,to", mine.me);
    check("the kiosk he works at, and the event he is at, with its place", mine.kiosks.map((k) => k.name).join() === "Kondhwa" && mine.events.map((x) => x.name + "/" + x.place).join() === "Phoenix Expo/Phoenix Marketcity, Viman Nagar", [mine.kiosks, mine.events]);
    check("who works with him: names and shifts", JSON.stringify(mine.with["1"]) === JSON.stringify([{ name: "Imran Shaikh", kiosk: kon.id, shift: "F" }, { name: "Zoya Shaikh", kiosk: kon.id, shift: "F" }]), mine.with["1"]);
    check("and who is with him at the event", mine.with["6"].some((x) => x.name === "Ayesha Pathan" && x.event === expo.id) && mine.with["6"].length === 3, mine.with["6"]);
    check("nobody on his day off", !mine.with["8"]);
    check("of the others, only names and shifts at his places", !/offs|base|salary|98[0-9]{8}|97[0-9]{8}|address|dob|Asha Khan|Rahul|"days"/.test(JSON.stringify(mine.with)), mine.with);
    check("the month is his, whatever else is sent", ok(s("myRoster", { month: now, employee_id: imran.id }), "asking for Imran's").me.id === sameer.id);
    const early = ok(s("myRoster", { month: "2000-01" }), "a month before he joined");
    check("a month before he joined has nothing of his", early.me === null && !Object.keys(early.with).length && early.kiosks.map((k) => k.name).join() === "Kondhwa", early);
    refused(s("myRoster", { month: "soon" }), "not a month", /Choose the month/);

    const Ay = ok(sp.call("login", { email: "ayesha@x.in", password: "secret1" }), "Ayesha logs in").token;
    const hers = ok(sp.call("myRoster", { month: now }, Ay), "Ayesha's month");
    check("paid per event day: no paid offs, no kiosk, her two events", hers.me.offs === null && !hers.kiosks.length && hers.events.map((x) => x.name).sort().join() === "Phoenix Expo,Wedding Show", hers);
    check("Sameer with her at the expo on the 6th; nobody at the wedding", JSON.stringify(hers.with["6"]) === JSON.stringify([{ name: "Sameer Khan", event: expo.id }]) && !hers.with["7"], hers.with);

    // ---- his slips: final ones only ----
    const last = srun("lastMonth_(todayStr_())");
    const before = srun("lastMonth_(lastMonth_(todayStr_()) + '-01')");
    const slips = ok(s("mySlips"), "his slips");
    check("only his final one: last month's is still a draft", slips.length === 1 && slips[0].month === before && Object.keys(slips[0]).sort().join() === "deductions_total,earnings_total,finalized_at,id,month,month_label,net_salary,pay_type", slips);
    const draft = ok(a("listMonth", { month: last }), "last month").rows.find((r) => r.employee.id === sameer.id).slip;
    const other = ok(a("listMonth", { month: before }), "the month before").rows.find((r) => r.employee.id === imran.id).slip;
    const one = ok(s("mySlip", { id: slips[0].id }), "his slip");
    check("the slip as it is emailed", /Sameer Khan/.test(one.text) && one.slip.net_salary === slips[0].net_salary && Object.keys(one).sort().join() === "slip,text", one);
    check("a draft is not found", s("mySlip", { id: draft.id }).code === "NOT_FOUND" && s("mySlipPdf", { id: draft.id }).code === "NOT_FOUND");
    check("someone else's is not found", s("mySlip", { id: other.id }).code === "NOT_FOUND" && s("mySlipPdf", { id: other.id }).code === "NOT_FOUND" && s("mySlip", { id: 9999 }).code === "NOT_FOUND");
    const pdf = ok(s("mySlipPdf", { id: slips[0].id }), "his PDF");
    check("the PDF, by the slip's file name", pdf.name === "2-Sameer-" + before + ".pdf" && Buffer.from(pdf.base64, "base64").toString().startsWith("%PDF"), pdf.name);

    // ---- his details: no pay ----
    const me = ok(s("myDetails"), "his details");
    check("his details", me.emp_no === 2 && me.name === "Sameer Khan" && me.kiosk === "Kondhwa" && me.phone === "9876543210" && me.email === "sameer@demo.local" && me.paid === "monthly", me);
    check("nothing about pay, nor the admins' notes", !["base_salary", "day_rate", "recurring", "notes", "paid_holidays", "status"].some((k) => k in me) && !/18000/.test(JSON.stringify(me)), me);

    // ---- a forgotten password: an admin sets a new one ----
    const sent = sp.mails.length;
    const fp = sp.call("forgotPassword", { email: "sameer@x.in" });
    check("no code for a salesperson, and the usual answer", fp.success && /If this email is registered/.test(fp.message) && sp.mails.length === sent && !srun("resetReqCache_(), rows_('Users').find((u) => u.email === 'sameer@x.in').otp"), fp);
    refused(sp.call("resetPassword", { email: "sameer@x.in", otp: "123456", password: "newpass1" }), "nor a reset with a code", /Invalid or expired code/);
    ok(s("changePassword", { current_password: "secret1", new_password: "secret2" }), "he can change his own");
    ok(a("saveUser", { id: sl.id, name: "Sameer Khan", email: "sameer@x.in", password: "secret3" }), "an admin sets a new password");
    check("which logs him out", s("me").code === "AUTH_EXPIRED");
    let T = ok(sp.call("login", { email: "sameer@x.in", password: "secret3" }), "he logs in with it").token;
    check("and he is still himself", sp.call("myRoster", { month: now }, T).data.me.id === sameer.id);

    // ---- another role, another employee ----
    check("made a manager, the login is nobody's", ok(a("saveUser", { id: sl.id, name: "Sameer Khan", email: "sameer@x.in", role: "manager" }), "now a manager").employee_id === 0);
    refused(a("saveUser", { id: sl.id, name: "Sameer Khan", email: "sameer@x.in", role: "salesperson" }), "back to salesperson needs the employee", /Choose the employee/);
    ok(a("saveUser", { id: sl.id, name: "Sameer Khan", email: "sameer@x.in", role: "salesperson", employee_id: sameer.id }), "his again");
    T = ok(sp.call("login", { email: "sameer@x.in", password: "secret3" }), "logs in").token;
    ok(a("saveUser", { id: sl.id, name: "Sameer Khan", email: "sameer@x.in", employee_id: rahul.id }), "the login moved to Rahul by mistake");
    check("another employee's login starts again", sp.call("me", {}, T).code === "AUTH_EXPIRED");
    ok(a("saveUser", { id: sl.id, name: "Sameer Khan", email: "sameer@x.in", employee_id: sameer.id }), "and back");

    // ---- leaving ends the login by itself ----
    T = ok(sp.call("login", { email: "sameer@x.in", password: "secret3" }), "logs in").token;
    ok(a("setEmployeeStatus", { id: sameer.id, status: "left", dol: srun("todayStr_()") }), "he leaves today");
    check("on his last day he can still look", sp.call("myRoster", { month: now }, T).success);
    ok(a("setEmployeeStatus", { id: sameer.id, status: "left", dol: srun("daysAgoStr_(1)") }), "he left yesterday");
    const ended = sp.call("myRoster", { month: now }, T);
    check("the day after, his login has ended", ended.code === "AUTH_EXPIRED" && /Your login has ended/.test(ended.message), ended);
    refused(sp.call("login", { email: "sameer@x.in", password: "secret3" }), "and he can't log in", /Your login has ended/);
    check("the logins list shows it", ok(a("listUsers"), "logins").find((u) => u.email === "sameer@x.in").employee.left === true);
    refused(a("saveUser", { name: "Again", email: "again@x.in", password: "secret1", role: "salesperson", employee_id: sameer.id }), "nor a new login for someone who has left", /has left/);
    ok(a("saveUser", { id: sl.id, name: "Sameer K", email: "sameer@x.in", password: "secret4" }), "his own login can still be edited");
    ok(a("setEmployeeStatus", { id: sameer.id, status: "active" }), "he is back");
    ok(sp.call("login", { email: "sameer@x.in", password: "secret4" }), "and logs in again");

    // ---- deleting the employee takes the login with it ----
    const temp = ok(a("saveEmployee", { emp_no: 40, name: "Short Stay", designation: "Salesperson Kiosk", doj: "2024-01-12", base_salary: 1000 }), "someone new");
    ok(a("saveUser", { name: "Short Stay", email: "short@x.in", password: "secret1", role: "salesperson", employee_id: temp.id }), "with a login");
    const T2 = ok(sp.call("login", { email: "short@x.in", password: "secret1" }), "who logs in").token;
    check("deleting them says so", /with their app login/.test(a("deleteEmployee", { id: temp.id }).message));
    check("and the login is gone", sp.call("me", {}, T2).code === "AUTH_EXPIRED" && !ok(a("listUsers"), "logins").some((u) => u.email === "short@x.in"));

    // ---- Reset all data takes the salespeople's logins (their employees go), keeps the others ----
    srun(`var __asked = ''; SpreadsheetApp.getUi = () => ({ ButtonSet: { OK_CANCEL: 1 }, Button: { OK: "ok", CANCEL: "cancel" }, prompt: (title, msg) => ((__asked = title + "\\n" + msg), { getSelectedButton: () => "ok", getResponseText: () => "RESET" }) })`);
    sp.ctx.resetAllData();
    const said = sp.alerts.pop();
    srun(`SpreadsheetApp.getUi = () => { throw new Error("no UI in tests"); }`);
    const left = srun("resetReqCache_(), rows_('Users').map((u) => u.role).sort().join()");
    check("the reset removes the salespeople's logins and says so", left === "manager,owner" && /Salespeople's logins: 2/.test(said), [left, said]);
}

/* ================= several reads in one request, and saved replies ================= */
{
    const lo = createEnv();
    lo.ctx.setupSheets();
    lo.alerts.length = 0;
    const lrun = (code) => vm.runInContext(code, lo.ctx);
    lrun(`(function () { const u = rows_("Users")[0]; u.email = "a@x.in"; u.salt = newSalt_(); u.pwd_hash = hashPwd_("admin123", u.salt); updateRows_("Users", [u]); })()`);
    lo.ctx.seedDemo();
    const A = ok(lo.call("login", { email: "a@x.in", password: "admin123" }), "admin login");
    ok(lo.call("saveUser", { name: "Meera", email: "m@x.in", password: "secret1", role: "manager" }, A.token), "add a manager");
    const Mg = ok(lo.call("login", { email: "m@x.in", password: "secret1" }), "manager login");
    const load = (reads, token) => lo.call("load", { reads }, token || A.token);
    const month = lrun("lastMonth_(todayStr_())");
    const slipIds = ok(lo.call("listMonth", { month }, A.token), "month").rows.filter((r) => r.slip).map((r) => r.slip.id);
    const emp = ok(lo.call("listEmployees", {}, A.token), "employees")[1].id;
    const sam = ok(lo.call("listEmployees", {}, A.token), "employees").find((e) => /^Sameer/.test(e.name));
    ok(lo.call("saveUser", { name: "Sameer", email: "s@x.in", password: "secret1", role: "salesperson", employee_id: sam.id }, A.token), "add a salesperson");
    const Sp = ok(lo.call("login", { email: "s@x.in", password: "secret1" }), "salesperson login");
    const samSlip = ok(lo.call("mySlips", {}, Sp.token), "his slips")[0].id;

    // every read there is, together and one by one: an admin's, and a salesperson's own
    const all = [
      ["bootstrap"], ["me"], ["dashboard"], ["listEmployees"], ["getRoster", { month }], ["getRoster", { month: "2026-01" }], ["listKiosks"], ["listMonth", { month }], ["listMonth", {}],
      ["getSlip", { id: slipIds[0] }], ["employeeSlips", { employee_id: emp }], ["listUsers"], ["getSettings"], ["listLogs", { limit: 20 }],
    ].map(([action, payload]) => ({ action, payload }));
    const mine = [["bootstrap"], ["me"], ["myRoster", { month }], ["myRoster", { month: "2026-01" }], ["mySlips"], ["mySlip", { id: samSlip }], ["mySlipPdf", { id: samSlip }], ["myDetails"]].map(([action, payload]) => ({ action, payload }));
    const covered = all.concat(mine).map((x) => x.action);
    const reads = Object.keys(lrun("READ_ACTIONS_")).filter((x) => x !== "ping" && x !== "load");
    check("every read is covered here", reads.every((x) => covered.includes(x)), reads.filter((x) => !covered.includes(x)));
    // the app keeps a list of its own (frontend/src/lib/api.js READS): an action missing there counts as a
    // save, so its own answer is thrown away as "maybe from before a save" and asked for again, up to 4 times
    {
        const src = require("fs").readFileSync(require("path").join(__dirname, "../../frontend/src/lib/api.js"), "utf8");
        const m = /const READS = new Set\(\[([^\]]*)\]\)/.exec(src);
        const app = m ? m[1].match(/"[^"]+"/g).map((s) => s.slice(1, -1)).sort() : [];
        const server = Object.keys(lrun("READ_ACTIONS_")).sort();
        check("the app's list of reads is the server's", JSON.stringify(app) === JSON.stringify(server), {
            onlyServer: server.filter((x) => !app.includes(x)),
            onlyApp: app.filter((x) => !server.includes(x)),
        });
    }
    const same =(a, b) => JSON.stringify(a) === JSON.stringify(b);
    const alone = all.map((x) => lo.call(x.action, x.payload || {}, A.token));
    const together = ok(load(all), "load everything");
    check("together the answers are the same as one by one", together.every((r, i) => r.success && same(r.data, alone[i].data)), all.filter((x, i) => !same((together[i] || {}).data, alone[i].data)));
    const backwards = ok(load(all.slice().reverse()), "load everything, the other way round").reverse();
    check("in any order", backwards.every((r, i) => same(r.data, alone[i].data)));
    const slips = ok(load(slipIds.map((id) => ({ action: "getSlip", payload: { id } }))), "all the month's slips");
    check("a month's slips", slips.length === slipIds.length && slips.every((r, i) => r.data.slip.id === slipIds[i] && same(r.data, lo.call("getSlip", { id: slipIds[i] }, A.token).data)));

    // a manager: each read is refused by itself
    const mAlone = all.map((x) => lo.call(x.action, x.payload || {}, Mg.token));
    const mTog = ok(load(all, Mg.token), "a manager loads everything");
    check("a manager gets the roster and their own, and is refused each of the rest", mTog.every((r, i) => (mAlone[i].success ? r.success && same(r.data, mAlone[i].data) : r.code === "FORBIDDEN" && r.data === undefined)), mTog.map((r) => r.code || "ok"));
    check("the manager's allowed ones really are just these", all.filter((x, i) => mTog[i].success).map((x) => x.action).join() === "bootstrap,me,getRoster,getRoster", all.filter((x, i) => mTog[i].success).map((x) => x.action));
    check("nothing about pay, phones or addresses in a manager's", !/base_salary|net_salary|day_rate|salary_days|98765|dob|address|slip_email_cc/.test(JSON.stringify(mTog)));
    const only = ok(load([{ action: "dashboard", role: "owner" }, { action: "getRoster", payload: { month }, role: "manager" }], Mg.token), "only for my role");
    check("an item for another role is left out, not refused", only[0] === null && only[1].success, only);
    check("naming a role gives nothing more", ok(load([{ action: "listEmployees", role: "manager" }], Mg.token), "asking as a manager")[0].code === "FORBIDDEN");

    // a salesperson: their own, together the same as one by one; all else refused, each by itself
    const sAlone = mine.map((x) => lo.call(x.action, x.payload || {}, Sp.token));
    const sTog = ok(load(mine, Sp.token), "a salesperson loads their own");
    check("a salesperson's own, together the same as one by one", sTog.every((r, i) => r.success && sAlone[i].success && same(r.data, sAlone[i].data)), mine.filter((x, i) => !(sTog[i] || {}).success || !same(sTog[i].data, sAlone[i].data)).map((x) => x.action));
    const sAll = ok(load(all, Sp.token), "a salesperson asks for everything");
    check("and is refused all but who they are", all.filter((x, i) => sAll[i].success).map((x) => x.action).join() === "bootstrap,me" && sAll.every((r) => r.success || r.code === "FORBIDDEN"), sAll.map((r) => r.code || "ok"));
    check("an admin and a manager are refused a salesperson's own", ok(load(mine.slice(2), A.token), "admin").every((r) => r.code === "FORBIDDEN") && ok(load(mine.slice(2), Mg.token), "manager").every((r) => r.code === "FORBIDDEN"));
    check("nobody's pay, phone or address in a salesperson's roster", !/base_salary|day_rate|98[0-9]{8}|97[0-9]{8}|address|dob|offs_usual/.test(JSON.stringify([sTog[2], sTog[3]])), sTog[2]);

    // what it won't do
    const before = [lrun("resetReqCache_(), JSON.stringify([rows_('Employees'), rows_('Users'), rows_('Salary_Slips'), rows_('Roster'), rows_('Settings'), rows_('Kiosks')])")][0];
    const acts = Object.keys(lrun("actions_()")).filter((x) => !reads.includes(x));
    const tried = acts.map((action) => ok(load([{ action, payload: { id: 1, month, employee_id: emp, name: "x", email: "a@x.in", password: "admin123", settings: { business_name: "Hacked" } } }]), "load " + action)[0]);
    check("no save, login, logout or load inside load (" + acts.length + " of them)", tried.every((r) => r.code === "BAD_ACTION") && acts.includes("saveSlip") && acts.includes("login") && acts.includes("load"), acts.filter((x, i) => tried[i].code !== "BAD_ACTION"));
    check("and nothing changed by trying", lrun("resetReqCache_(), JSON.stringify([rows_('Employees'), rows_('Users'), rows_('Salary_Slips'), rows_('Roster'), rows_('Settings'), rows_('Kiosks')])") === before);
    check("odd items are refused, not a crash", ok(load([null, {}, { action: 5 }, { action: "constructor" }, { action: "__proto__" }, { action: "toString" }, "bootstrap", { action: "me" }]), "odd items").map((r) => r.code || "ok").join() === "BAD_ACTION,BAD_ACTION,BAD_ACTION,BAD_ACTION,BAD_ACTION,BAD_ACTION,BAD_ACTION,ok");
    const mixed = ok(load([{ action: "getSlip", payload: { id: 99999 } }, { action: "getRoster", payload: { month: "soon" } }, { action: "me" }]), "some fail");
    check("one that fails doesn't take the others with it", mixed[0].code === "NOT_FOUND" && /Choose the month/.test(mixed[1].message) && mixed[2].success, mixed);
    refused(load([]), "nothing to load", /nothing to load/);
    refused(load("bootstrap"), "not a list", /nothing to load/);
    refused(load(Array.from({ length: 41 }, () => ({ action: "me" }))), "more than 40", /Too much/);
    check("40 is fine", ok(load(Array.from({ length: 40 }, () => ({ action: "me" }))), "40").length === 40);
    check("not without a login", lo.call("load", { reads: [{ action: "me" }] }).code === "AUTH_EXPIRED" && lo.call("load", { reads: [{ action: "me" }] }, "x".repeat(64)).code === "AUTH_EXPIRED");

    // with the login itself
    const first = [{ action: "bootstrap" }, { action: "dashboard", role: "owner" }, { action: "getRoster", payload: { month }, role: "manager" }, { action: "listEmployees" }];
    const la = ok(lo.call("login", { email: "a@x.in", password: "admin123", reads: first }), "log in and load");
    check("an admin's first screen comes with the login", la.loaded.length === 4 && same(la.loaded[1].data, lo.call("dashboard", {}, A.token).data) && la.loaded[2] === null && la.loaded[0].data.user.role === "owner", la.loaded.map((x) => x && x.success));
    const lm = ok(lo.call("login", { email: "m@x.in", password: "secret1", reads: first }), "a manager logs in and loads");
    check("a manager's, and nothing of an admin's", lm.loaded[1] === null && lm.loaded[2].success && lm.loaded[3].code === "FORBIDDEN" && Object.keys(lm.loaded[0].data.settings).length === 2, lm.loaded);
    const firstS = first.concat([{ action: "myRoster", payload: { month }, role: "salesperson" }]);
    const ls = ok(lo.call("login", { email: "s@x.in", password: "secret1", reads: firstS }), "a salesperson logs in and loads");
    check("a salesperson's first screen comes with the login, and nobody else's", ls.loaded[1] === null && ls.loaded[2] === null && ls.loaded[3].code === "FORBIDDEN" && ls.loaded[4].success && same(ls.loaded[4].data, lo.call("myRoster", { month }, Sp.token).data), ls.loaded.map((x) => x && (x.code || "ok")));
    check("no reads asked for: the login is as it always was",Object.keys(ok(lo.call("login", { email: "a@x.in", password: "admin123" }), "plain login")).join() === "token,user");
    check("a wrong password loads nothing", lo.call("login", { email: "a@x.in", password: "nope", reads: first }).data === undefined);
    check("too many reads don't stop a login", ok(lo.call("login", { email: "a@x.in", password: "admin123", reads: Array.from({ length: 99 }, () => ({ action: "me" })) }), "login").loaded === undefined);

    // ---- a saved reply belongs to whoever asked ----
    const rid = (k) => "11111111-2222-3333-4444-" + String(k).padStart(12, "0");
    ok(lo.call("listEmployees", {}, A.token, undefined, rid(1)), "an admin's list, with a request id");
    check("the id alone opens nothing", lo.call("listEmployees", {}, "", undefined, rid(1)).code === "AUTH_EXPIRED" && lo.call("listEmployees", {}, undefined, undefined, rid(1)).code === "AUTH_EXPIRED");
    check("nor with a manager's login", lo.call("listEmployees", {}, Mg.token, undefined, rid(1)).code === "FORBIDDEN");
    const ridLoad = lo.call("load", { reads: [{ action: "listEmployees" }] }, A.token, undefined, rid(2));
    check("the same for load", ridLoad.success && lo.call("load", { reads: [{ action: "listEmployees" }] }, Mg.token, undefined, rid(2)).data[0].code === "FORBIDDEN");
    const l1 = lo.call("login", { email: "a@x.in", password: "admin123", reads: first }, undefined, undefined, rid(3));
    const l2 = lo.call("login", { email: "a@x.in", password: "admin123", reads: first }, undefined, undefined, rid(3));
    check("a login retried by its own phone gets the same session, without the figures kept beside it", l1.data.token === l2.data.token && !!l1.data.loaded && l2.data.loaded === undefined);
    check("no figures are kept with a login's saved reply", ![...lo.cache.entries()].some(([k, v]) => k.startsWith("rq_" + rid(3)) && /base_total|net/.test(v)));
    check("another password with that id is not handed the session", !lo.call("login", { email: "a@x.in", password: "guess", reads: first }, undefined, undefined, rid(3)).success);
    const e0 = ok(lo.call("listEmployees", {}, A.token), "list")[0];
    const s1 = lo.call("saveSlip", { employee_id: e0.id, month: "2026-01" }, A.token, undefined, rid(4));
    const s2 = lo.call("saveSlip", { employee_id: e0.id, month: "2026-01" }, A.token, undefined, rid(4));
    check("a save retried is still done once, and answered the same", s1.success && s2.success && s1.data.slip.id === s2.data.slip.id);

    // ---- a ceiling on the Sheets calls each request makes, so that it can't creep up unnoticed ----
    let n = 0;
    const sh = lo.ss.getSheetByName("Users"), RP = Object.getPrototypeOf(sh.getRange(1, 1)), SP = Object.getPrototypeOf(sh), SS = Object.getPrototypeOf(lo.ss);
    const undo = [];
    const count = (proto, names) => names.forEach((k) => { const o = proto[k]; undo.push(() => (proto[k] = o)); proto[k] = function (...x) { n++; return o.apply(this, x); }; });
    count(RP, ["getValues", "getValue", "setValues", "setValue", "clearContent", "setNumberFormat"]);
    count(SP, ["getLastRow", "getMaxRows"]);
    count(SS, ["getSheetByName"]);
    const cost = (action, payload, token) => { n = 0; lo.call(action, payload, token === undefined ? A.token : token); return n; };
    const r = (...list) => ({ reads: list.map(([action, payload]) => ({ action, payload })) });
    const costs = {
      home: cost("load", r(["bootstrap"], ["dashboard"])),
      tabs: cost("load", r(["listMonth", { month }], ["listEmployees"], ["getRoster", { month, ev: 2 }], ["getRoster", { month: "2026-01", ev: 2 }], ["getRoster", { month: "2026-02", ev: 2 }], ["listKiosks"])),
      slips: cost("load", { reads: slipIds.map((id) => ({ action: "getSlip", payload: { id } })) }),
      managerHome: cost("load", r(["bootstrap"], ["getRoster", { month, ev: 2 }]), Mg.token),
      login: cost("login", { email: "a@x.in", password: "admin123", reads: first }, ""),
      salesHome: cost("load", r(["bootstrap"], ["myRoster", { month }], ["mySlips"]), Sp.token),
      salesLogin: cost("login", { email: "s@x.in", password: "secret1", reads: firstS }, ""),
    };
    undo.forEach((f) => f());
    // events (Dec 2026) added one sheet each: the Events tab to a roster, and to Home the roster, which says
    // whether someone paid per event day without a slip yet is due one
    check("Sheets calls: Home 15, the other tabs 21, a month's slips 18, a manager's start 18, login with Home 33", costs.home <= 15 && costs.tabs <= 21 && costs.slips <= 18 && costs.managerHome <= 18 && costs.login <= 33, costs);
    // a salesperson's: their employee on every request, the whole roster for who works with them, their slips
    check("Sheets calls: a salesperson's start 21, their login with it 36", costs.salesHome <= 21 && costs.salesLogin <= 36, costs);
    console.log("Sheets calls in one request:", JSON.stringify(costs));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
