import { api, ApiError } from "./api";
import { cachedData, handOver, isLive, onItsWay, track } from "./cached";
import { isAdmin, isSales, lastMonth, shiftMonth, thisMonth } from "./format";

/**
 * Ask Google for several screens in one request.
 *
 * Six screens asked for one by one cost six trips of some three seconds each; together they cost one.
 * The answers go where each screen keeps its own (cached.js), so a tab that is tapped afterwards is
 * already there, and one tapped meanwhile waits for this answer instead of asking again.
 */

/* ---------- what each screen asks for: the key it is kept under, the action, what is sent ---------- */

export const READ = {
  dashboard: () => ({ key: "dashboard", action: "dashboard" }),
  employees: () => ({ key: "employees", action: "listEmployees" }),
  employeeSlips: (id) => ({ key: "slips_of_" + id, action: "employeeSlips", payload: { employee_id: id } }),
  month: (m) => ({ key: "month_" + m, action: "listMonth", payload: { month: m } }),
  slip: (id) => ({ key: "slip_" + id, action: "getSlip", payload: { id } }),
  roster: (m) => ({ key: "roster_" + m, action: "getRoster", payload: { month: m, ev: 2 } }), // ev: this app can read events, with their names
  kiosks: () => ({ key: "kiosks", action: "listKiosks" }),
  users: () => ({ key: "users", action: "listUsers" }),
  logs: (q) => ({ key: "logs_" + (q || "all"), action: "listLogs", payload: { q, limit: 300 } }),
  // a salesperson's own
  myRoster: (m) => ({ key: "my_roster_" + m, action: "myRoster", payload: { month: m } }),
  mySlips: () => ({ key: "my_slips", action: "mySlips" }),
  myDetails: () => ({ key: "my_details", action: "myDetails" }),
};

const asRead = ({ action, payload, role }) => ({ action, payload: payload || {}, ...(role ? { role } : {}) });

// an older backend has no "load": then the screen being opened asks by itself, and nothing is fetched ahead
let backendKnows = true;
const MOST = 40; // what the server takes at once

/**
 * Promises for a list of reads, in order, asked for in one request. Those with a key are kept; one that
 * is already on its way isn't asked for twice. A read that fails rejects by itself. `ahead`: nobody is
 * waiting for these yet, so they are not worth a request each.
 */
export function loadTogether(list, ahead = false) {
  const out = new Array(list.length);
  const todo = [];
  list.forEach((x, i) => {
    const there = x.key && onItsWay(x.key);
    if (!there) return todo.push(i);
    out[i] = there.then((r) => r.d);
    out[i].catch(() => {});
  });
  for (let a = 0; a < todo.length; a += MOST) {
    const part = todo.slice(a, a + MOST);
    const all = ask(part.map((i) => list[i]), ahead);
    part.forEach((i, n) => {
      const one = all.then((answers) => answers[n]());
      out[i] = list[i].key ? track(list[i].key, one).then((r) => r.d) : one;
      out[i].catch(() => {}); // whoever asked deals with it; in the background, nobody
    });
  }
  return out;
}

const alone = (x) => api(x.action, x.payload || {}).then((r) => r.data);

// one function per read, which gives its answer or throws its own error
async function ask(reads, ahead) {
  if (backendKnows && reads.length > 1) {
    try {
      const r = await api("load", { reads: reads.map(asRead) });
      return reads.map((x, n) => () => {
        const a = r.data[n];
        if (a && a.success) return a.data;
        throw new ApiError((a && a.message) || "Request failed", (a && a.code) || "SKIPPED");
      });
    } catch (e) {
      if (e.code !== "BAD_ACTION") throw e;
      backendKnows = false;
    }
  }
  if (ahead && !backendKnows) throw new ApiError("Not fetched ahead", "SKIPPED");
  const each = reads.map(alone);
  each.forEach((p) => p.catch(() => {}));
  return each.map((p) => () => p);
}

/* ---------- when ---------- */

// Data saver on: only what is on the screen
const sparing = () => {
  try {
    return !!(navigator.connection && navigator.connection.saveData);
  } catch {
    return false;
  }
};

// the read behind the address being opened; null for a screen that has none
function readFor(hash, user) {
  const admin = isAdmin(user);
  const [page, arg] = String(hash || "").replace(/^#\/?/, "").split("?")[0].split("/");
  const month = /^\d{4}-\d{2}$/.test(arg || "") ? arg : null;
  if (isSales(user)) {
    if (page === "payslips") return READ.mySlips();
    if (page === "details") return READ.myDetails();
    return ["more", "account"].includes(page) ? null : READ.myRoster(page === "mine" && month ? month : thisMonth());
  }
  if (page === "roster" || (!admin && page !== "more" && page !== "account")) return READ.roster(page === "roster" && month ? month : thisMonth());
  if (!admin) return null;
  if (page === "employees") return READ.employees();
  if (page === "payroll") return READ.month(month || lastMonth());
  if (page === "slips" && Number(arg)) return READ.slip(Number(arg));
  if (page === "kiosks") return READ.kiosks();
  if (page === "users") return READ.users();
  return ["more", "account", "settings", "logs"].includes(page) ? null : READ.dashboard();
}

/** The app is being opened by someone logged in: who they are and their screen, in one request. */
export function loadOpening(user) {
  const screen = readFor(window.location.hash, user);
  return loadTogether([{ action: "bootstrap" }, screen].filter(Boolean))[0];
}

/** …and, at the same time, what the other tabs show. Roster: the months either side as well. */
export function loadTabs(user) {
  if (sparing() || !backendKnows) return;
  const now = thisMonth();
  // a salesperson: this month and next, their slips and their details
  if (isSales(user)) return void loadTogether([READ.myRoster(now), READ.myRoster(shiftMonth(now, 1)), READ.mySlips(), READ.myDetails()], true);
  const months = [now, shiftMonth(now, -1), shiftMonth(now, 1)].map(READ.roster);
  if (!isAdmin(user)) return void loadTogether(months, true);
  const pay = READ.month(lastMonth());
  // Payroll before Employees: the sheet both need is then read once
  const got = loadTogether([pay, READ.employees(), ...months, READ.kiosks(), READ.dashboard()], true);
  got[0].then(loadSlips).catch(() => {});
}

/**
 * The slips of a month that has just been answered, so that opening one doesn't wait — those not asked for
 * since the app was opened, and those the list shows have changed.
 */
export function loadSlips(month) {
  if (sparing() || !backendKnows || !month || !month.rows) return;
  const want = month.rows.filter((r) => r.slip && (!isLive("slip_" + r.slip.id) || changed(r.slip))).map((r) => READ.slip(r.slip.id));
  if (want.length) loadTogether(want.slice(0, MOST), true);
}

// is the slip kept here any different from the one in the list?
function changed(brief) {
  const d = cachedData("slip_" + brief.id);
  if (!d) return true;
  return ["status", "net_salary", "days_off", "unpaid_days", "event_days", "emailed_at", "pdf_url"].some((k) => (d.slip[k] || "") !== (brief[k] || ""));
}

/** The roster's months either side of the one on screen. `read`: READ.myRoster for a salesperson's own. */
export function loadRosterAround(month, read = READ.roster) {
  if (sparing() || !backendKnows) return;
  const want = [shiftMonth(month, -1), shiftMonth(month, 1)].map(read).filter((x) => !cachedData(x.key));
  if (want.length) loadTogether(want, true);
}

/* ---------- with the login itself ---------- */

// the role isn't known until the server answers, so each kind of login's first screen is asked for
export const loginReads = () => {
  const list = [
    { action: "bootstrap" },
    { ...READ.dashboard(), role: "owner" },
    { ...READ.roster(thisMonth()), role: "manager" },
    { ...READ.myRoster(thisMonth()), role: "salesperson" },
  ];
  return { list, reads: list.map(asRead) };
};

/** What came with the login: the first screen's figures are handed to it; returns the bootstrap, if it came. */
export function takeLoaded(list, loaded) {
  if (!Array.isArray(loaded)) return null;
  list.forEach((x, i) => {
    const a = loaded[i];
    if (x.key && a && a.success) handOver(x.key, a.data);
  });
  return loaded[0] && loaded[0].success ? loaded[0].data : null;
}
