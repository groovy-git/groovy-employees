import { cachedData, dropData, patchData, replaceData } from "./cached";
import { r2 } from "./format";

/**
 * After a save, the lists that show the same thing are put right from the save's own reply. They are
 * still asked for again when they are opened; until that answer comes, they don't show the old amount.
 */

const BRIEF = [
  "id", "month", "month_label", "employee_id", "status", "base_salary", "earnings_total", "deductions_total", "net_salary", "days_off", "unpaid_days",
  "pay_type", "event_days", "emailed_at", "emailed_to", "pdf_url", "month_days", "worked_days", "paid_days",
];
const briefOf = (slip) => Object.fromEntries(BRIEF.map((k) => [k, slip[k]]));

// the month's totals from its rows — the same sums as backend/slips.gs monthSummary_
function summaryOf(old, rows) {
  const slips = rows.map((r) => r.slip).filter(Boolean);
  const finals = slips.filter((s) => s.status === "final");
  // paid per event day: due a slip once they have one, or event dates on the roster
  const due = rows.filter((r) => r.slip || r.employee.pay_type !== "event" || r.employee.roster_event_days > 0).length;
  return {
    ...old,
    employees: due,
    on_call: rows.length - due,
    not_started: due - slips.length,
    drafts: slips.length - finals.length,
    finals: finals.length,
    emailed: finals.filter((s) => s.emailed_at).length,
    total_net: r2(slips.reduce((a, s) => a + s.net_salary, 0)),
  };
}

function putInMonth(month, employeeId, slip) {
  patchData("month_" + month, (d) => {
    if (!d.rows.some((r) => r.employee.id === employeeId)) return d;
    const rows = d.rows.map((r) => (r.employee.id === employeeId ? { ...r, slip } : r));
    return { ...d, rows, summary: summaryOf(d.summary, rows) };
  });
  // Home's card is about one month; the same totals
  patchData("dashboard", (d) => {
    const m = cachedData("month_" + month);
    return d.month === month && m ? { ...d, payroll: { ...d.payroll, ...m.summary } } : d;
  });
}

/** A slip was saved, finalized, reopened, emailed…: `detail` is the reply. */
export function slipSaved(detail) {
  const brief = briefOf(detail.slip);
  replaceData("slip_" + brief.id, detail);
  putInMonth(brief.month, brief.employee_id, brief);
  patchData("slips_of_" + brief.employee_id, (list) => {
    if (!list.some((s) => s.id === brief.id)) return list;
    return list.map((s) => (s.id === brief.id ? { ...s, ...brief } : s));
  });
}

export function slipGone(slip) {
  dropData("slip_" + slip.id);
  putInMonth(slip.month, slip.employee_id, null);
  patchData("slips_of_" + slip.employee_id, (list) => list.filter((s) => s.id !== slip.id));
}

/** An employee was added or changed. */
export function employeeSaved(e) {
  if (!e || !e.id) return;
  patchData("employees", (list) => (list.some((x) => x.id === e.id) ? list.map((x) => (x.id === e.id ? e : x)) : [...list, e]));
}

export function employeeGone(id) {
  patchData("employees", (list) => list.filter((x) => x.id !== id));
}
