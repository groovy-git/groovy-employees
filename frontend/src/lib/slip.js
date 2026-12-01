import { r2 } from "./format";

/**
 * The slip's figures as they are being typed — the same arithmetic as backend/slips.gs computeSlip_.
 * These only feed the screen: on save the server works everything out again from the base, the days
 * off, the event days and the lines, and never takes a total from the app.
 *
 * The days off come in four kinds, as counts: paidOff / paidHalf / unpaidOff / unpaidHalf (a half day
 * counts as one half day). `leaveAmount` / `holidayAmount` / `eventAmount` are what the admin typed
 * over the worked-out amounts ("" = not typed). Someone paid per event day (`eventPaid`) has no base
 * and no days off.
 */
export function slipFigures({ base, salaryDays, paidHolidays, paidOff, paidHalf, unpaidOff, unpaidHalf, items, leaveAmount, holidayAmount, eventPaid, eventDays, eventRate, eventAmount }) {
  const n = (v) => (eventPaid ? 0 : Number(v) || 0);
  const b = n(base);
  const paid = n(paidHolidays);
  const perDay = eventPaid ? 0 : b / (Number(salaryDays) || 30);
  const paidUsed = r2(n(paidOff) + n(paidHalf) / 2);
  const unpaid = r2(n(unpaidOff) + n(unpaidHalf) / 2);
  const unused = Math.max(0, r2(paid - paidUsed));
  const leaveAuto = Math.round(perDay * unpaid);
  const holidayAuto = Math.round(perDay * unused);
  const days = Number(eventDays) || 0;
  const rate = Number(eventRate) || 0;
  const eventAuto = r2(days * rate);
  const typed = (v, auto) => (v === "" || v === null || v === undefined || isNaN(Number(v)) ? auto : r2(Number(v)));
  const leave = unpaid > 0 ? typed(leaveAmount, leaveAuto) : 0;
  const holiday = unused > 0 ? typed(holidayAmount, holidayAuto) : 0;
  const event = days > 0 ? typed(eventAmount, eventAuto) : 0;
  const sum = (kind) => items.filter((i) => i.kind === kind).reduce((a, i) => a + (Number(i.amount) || 0), 0);
  const earnings = r2(sum("earning") + holiday + event);
  const deductions = r2(sum("deduction") + leave);
  return {
    perDay: r2(perDay), paidUsed, daysOff: r2(paidUsed + unpaid), unpaid, unused, leaveAuto, holidayAuto, leave, holiday,
    eventDays: days, eventRate: rate, eventAuto, event,
    earnings, deductions, net: r2(b + earnings - deductions),
  };
}

export const daysLabel = (n) => (n === 0.5 ? "half day" : `${n} ${n === 1 ? "day" : "days"}`);

// event days are always written as a number: "0.5 days × ₹800" reads as a sum, "half day × ₹800" doesn't
export const eventDaysLabel = (n) => `${n} ${n === 1 ? "day" : "days"}`;

// whole or half days, 0 to 31 — the rule the server applies to event days
export function validDaysOff(v) {
  const n = Number(v);
  return v !== "" && !isNaN(n) && n >= 0 && n <= 31 && Math.abs(n * 2 - Math.round(n * 2)) < 1e-9;
}

/**
 * What is wrong with these days off, in the server's words (backend/slips.gs checkOff_), or null.
 * Paid days off can't be more than the paid holidays, and the paid holidays are used first: a whole
 * day can't be unpaid while a whole paid holiday is left, nor a half day while half of one is left.
 */
export function offProblem({ paidOff, paidHalf, unpaidOff, unpaidHalf }, paidHolidays) {
  const v = [paidOff, paidHalf, unpaidOff, unpaidHalf].map((x) => (x === "" || x === undefined ? 0 : Number(x)));
  if (v.some((x) => isNaN(x) || x < 0 || x > 31 || Math.floor(x) !== x)) return "Days off are counted in whole days and half days, 0 to 31";
  const [po, ph, uo, uh] = v;
  const paid = Number(paidHolidays) || 0;
  const used = r2(po + ph / 2);
  if (r2(used + uo + uh / 2) > 31) return "Days off can't be more than 31";
  if (used > paid) return paid ? `Paid days off can't be more than the ${paid} paid holiday${paid === 1 ? "" : "s"}` : "There are no paid holidays this month, so days off are unpaid";
  const left = r2(paid - used);
  if ((uo > 0 && left >= 1) || (uh > 0 && left >= 0.5)) return `Use the paid holidays first: ${daysLabel(left)} left`;
  return null;
}

/* ---------- dates marked on the calendar ---------- */

// what a date can be marked as, in the order they are offered and printed (backend/slipdoc.gs MARK_LABELS_)
export const MARKS = [
  { key: "paid", count: "paidOff", label: "Paid day off", list: "Paid off", short: "P", tone: "paid" },
  { key: "paid_half", count: "paidHalf", label: "Paid half day", list: "Paid ½ off", short: "½P", tone: "paid half" },
  { key: "unpaid", count: "unpaidOff", label: "Unpaid day off", list: "Unpaid off", short: "U", tone: "unpaid" },
  { key: "unpaid_half", count: "unpaidHalf", label: "Unpaid half day", list: "Unpaid ½ off", short: "½U", tone: "unpaid half" },
  { key: "event", count: "event", label: "Event day", list: "Event days", short: "E", tone: "event" },
];
const markOf = (key) => MARKS.find((m) => m.key === key);
export const OFF_MARK_KEYS = ["paid", "paid_half", "unpaid", "unpaid_half"];

/**
 * A date can be a day off and an event: "unpaid+event" is a day away from the kiosk, at an event. "event"
 * alone is an event as well as a full day. { off, paid, half, event, tone }, or null for no mark.
 */
export function markParts(mark) {
  const [a, b, c] = String(mark || "").split("+");
  if (c !== undefined) return null;
  if (a === "event" && b === undefined) return { off: "", paid: false, half: false, event: true, tone: "event" };
  if (!OFF_MARK_KEYS.includes(a) || (b !== undefined && b !== "event")) return null;
  const event = b === "event";
  return { off: a, paid: !a.startsWith("unpaid"), half: a.endsWith("_half"), event, tone: markOf(a).tone + (event ? " atevent" : "") };
}

const joinMark = (paid, half, event) => (paid ? "paid" : "unpaid") + (half ? "_half" : "") + (event ? "+event" : "");

// "½U+E" in a calendar's box; "unpaid half day, and an event" in words
export function markShort(mark) {
  const p = markParts(mark);
  return !p ? "" : !p.off ? "E" : markOf(p.off).short + (p.event ? "+E" : "");
}
export function markWords(mark) {
  const p = markParts(mark);
  return !p ? "" : !p.off ? "Event as well as the kiosk" : markOf(p.off).label + (p.event ? ", and an event" : "");
}

/** What the marked dates come to: { paidOff, paidHalf, unpaidOff, unpaidHalf, event, off } (off = how many dates are days off). */
export function marksToCounts(marks) {
  const c = { paidOff: 0, paidHalf: 0, unpaidOff: 0, unpaidHalf: 0, event: 0 };
  Object.values(marks || {}).forEach((k) => {
    const p = markParts(k);
    if (p && p.off) c[markOf(p.off).count]++;
    if (p && p.event) c.event++;
  });
  c.off = c.paidOff + c.paidHalf + c.unpaidOff + c.unpaidHalf;
  return c;
}

// the marks without their days off, or without their events: the other half of a date that is both stays
const mapMarks = (marks, fn) => Object.fromEntries(Object.entries(marks || {}).map(([d, v]) => [d, fn(markParts(v), v)]).filter(([, v]) => v));
export const withoutOffs = (marks) => mapMarks(marks, (p) => (p && p.event ? "event" : ""));
export const withoutEvents = (marks) => mapMarks(marks, (p) => (p ? p.off : ""));
export const onlyOffs = withoutEvents;

/* ---------- choosing on the calendar ---------- */

// what a date can be, as it is asked; paid or unpaid is a second question (setPaid)
export const DAY_KINDS = [
  { key: "off", label: "Day off", hint: "Not working", short: "", tone: "paid" },
  { key: "half", label: "Half day off", hint: "Half the day at the kiosk", short: "½", tone: "paid half" },
  { key: "event", label: "Event instead of the kiosk", hint: "A day off at the kiosk, and event pay", short: "E", tone: "paid atevent" },
  { key: "halfEvent", label: "Half day at the kiosk, and an event", hint: "Half a day off at the kiosk, and event pay", short: "½E", tone: "paid half atevent" },
  { key: "extra", label: "Event as well as the kiosk", hint: "A full day at the kiosk, and event pay", short: "E", tone: "event" },
];

export function kindOf(mark) {
  const p = markParts(mark);
  if (!p) return "";
  if (!p.off) return "extra";
  return p.event ? (p.half ? "halfEvent" : "event") : p.half ? "half" : "off";
}

/**
 * The same days off with the paid offs given out so that the rules hold (offProblem): no more paid than
 * there are, and none unpaid while one is left. They stay with the dates that have them where they can;
 * `first` is given one before any other, `last` only if nothing else can use it. Offs that are left over
 * go to the earliest unpaid ones, whole days before half days. No date is added, lost, or changes size.
 */
export function settleMarks(marks, paidHolidays, { first, last } = {}) {
  const list = Object.keys(marks || {})
    .map(Number)
    .sort((a, b) => a - b)
    .map((day) => ({ day, p: markParts(marks[day]) }))
    .filter((x) => x.p);
  const out = {};
  list.forEach(({ day, p }) => !p.off && (out[day] = "event"));
  const offs = list.filter((x) => x.p.off);
  const rank = (x) => (x.day === first ? 0 : x.day === last ? 3 : x.p.paid ? 1 : 2);
  let left = Number(paidHolidays) || 0;
  [...offs]
    .sort((a, b) => rank(a) - rank(b) || Number(a.p.half) - Number(b.p.half) || a.day - b.day)
    .forEach(({ day, p }) => {
      const size = p.half ? 0.5 : 1;
      const paid = left >= size;
      if (paid) left = r2(left - size);
      out[day] = joinMark(paid, p.half, p.event);
    });
  return out;
}

/** The marks after saying what a date was (a key of DAY_KINDS, or "" for a full day at the kiosk). */
export function setKind(marks, day, kind, paidHolidays) {
  const next = { ...marks };
  const was = markParts(marks[day]);
  if (!kind) delete next[day];
  else if (kind === "extra") next[day] = "event";
  else {
    const half = kind === "half" || kind === "halfEvent";
    // as it was, if it is only the event that changes; otherwise unpaid until an off is found for it
    next[day] = joinMark(!!was && was.paid && was.half === half, half, kind === "event" || kind === "halfEvent");
  }
  return settleMarks(next, paidHolidays);
}

/** The marks after making a date paid or unpaid, with another date changing the other way if need be. */
export function setPaid(marks, day, paid, paidHolidays) {
  const p = markParts(marks[day]);
  if (!p || !p.off) return marks;
  return settleMarks(marks, paidHolidays, paid ? { first: day } : { last: day });
}

/** The dates that became paid or unpaid between two sets of marks: [{ day, paid }]. */
export function swapped(before, after) {
  return Object.keys(after)
    .map(Number)
    .sort((a, b) => a - b)
    .map((day) => ({ day, a: markParts(before[day]), b: markParts(after[day]) }))
    .filter(({ a, b }) => a && b && a.off && b.off && a.paid !== b.paid)
    .map(({ day, b }) => ({ day, paid: b.paid }));
}

// 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd"
export function ordinal(n) {
  const t = n % 100;
  return n + (t >= 11 && t <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
}

/** The marked dates by kind: [{ key, list: "Paid off", days: "2nd, 24th" }] for each kind that has any. A date that is both is in both. */
export function markList(marks, keys) {
  const days = Object.keys(marks || {}).map(Number).sort((a, b) => a - b);
  const is = (d, key) => {
    const p = markParts(marks[d]);
    return !!p && (key === "event" ? p.event : p.off === key);
  };
  return MARKS.filter((m) => !keys || keys.includes(m.key))
    .map((m) => ({ key: m.key, list: m.list, days: days.filter((d) => is(d, m.key)).map(ordinal).join(", ") }))
    .filter((m) => m.days);
}
