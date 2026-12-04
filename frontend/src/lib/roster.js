import { fmtTime, monthLabel, shiftMonth } from "./format";
import { ordinal } from "./slip";

/**
 * The roster, as the screen needs it. A date is stored as a short code (backend/roster.gs):
 *   "F1" full day at kiosk 1 · "M1" morning · "E2" evening · "M1,E2" both, at two kiosks · "O" off
 *   "V" at an event instead of the kiosk · "M1,V" a morning at the kiosk, and an event
 *   "F1,V" the full day at kiosk 1, and an event as well (no day off)
 *   "V7" at event 7 — every "V" can name its event: "M1,V7", "F1,V7". A plain "V" is an event not named.
 * The server checks every code again on save. Someone paid per event day (offs === null) is on the roster
 * without a kiosk; a date of theirs is an event or nothing.
 */

export const SHIFTS = [
  { key: "F", label: "Full", short: "Full" },
  { key: "M", label: "Morning", short: "Morn" },
  { key: "E", label: "Evening", short: "Eve" },
];
export const shiftOf = (key) => SHIFTS.find((s) => s.key === key);

/** "M1,E2" → { off, event, eventId, parts: [{ shift, kiosk }] }; "M1,V7" has eventId 7. null for a date not filled in. */
export function parseDay(v) {
  if (!v) return null;
  if (v === "O") return { off: true, event: false, eventId: 0, parts: [] };
  const tokens = v.split(",");
  const ev = /^V(\d*)$/.exec(tokens[tokens.length - 1]);
  return {
    off: false,
    event: !!ev,
    eventId: ev && ev[1] ? Number(ev[1]) : 0,
    parts: (ev ? tokens.slice(0, -1) : tokens).map((t) => ({ shift: t[0], kiosk: Number(t.slice(1)) })),
  };
}

/** What someone does at one kiosk on a date: { here: "M", away: [{ shift, kiosk }], off, event, eventId }. */
export function dayAt(v, kioskId) {
  const d = parseDay(v);
  if (!d) return { blank: true, away: [] };
  const here = d.parts.find((p) => p.kiosk === kioskId);
  return { off: d.off, event: d.event, eventId: d.eventId, here: here ? here.shift : null, away: d.parts.filter((p) => p.kiosk !== kioskId) };
}

/* ---------- events ---------- */

/** The same date at another event (it must have one): withEvent("M1,V", 7) → "M1,V7". */
export const withEvent = (v, id) => String(v || "").replace(/(^|,)V\d*$/, `$1V${id || ""}`);
/** The date without its event: "F1,V7" → "F1", "V7" → "". */
export const withoutEvent = (v) => String(v || "").replace(/(^|,)V\d*$/, "");
export const eventIdOf = (v) => parseDay(v)?.eventId || 0;
export const isEventOnly = (v) => !!parseDay(v)?.event && !parseDay(v).parts.length;

// "2026-12" and 5 → "2026-12-05"
export const dateIn = (month, d) => `${month}-${String(d).padStart(2, "0")}`;

/** The events on one date of the month. */
export const eventsOn = (events, month, d) => (events || []).filter((x) => x.from <= dateIn(month, d) && x.to >= dateIn(month, d));

/** The dates of the month an event is on: [{ d, wd, dow }]. */
export const eventDates = (x, month, dates) => dates.filter(({ d }) => x.from <= dateIn(month, d) && x.to >= dateIn(month, d));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "6–8 Dec", "7 Dec", "30 Nov – 2 Dec" */
export function eventDays(x) {
  const day = (s) => Number(s.slice(8, 10));
  const mon = (s) => MONTHS[Number(s.slice(5, 7)) - 1];
  if (x.from === x.to) return `${day(x.from)} ${mon(x.from)}`;
  if (x.from.slice(0, 7) === x.to.slice(0, 7)) return `${day(x.from)}–${day(x.to)} ${mon(x.to)}`;
  return `${day(x.from)} ${mon(x.from)} – ${day(x.to)} ${mon(x.to)}`;
}

/** "Phoenix Marketcity · 11 AM – 10 PM" */
export const eventWhere = (x) => [x.place, x.time].filter(Boolean).join(" · ");

/** Short names for small boxes, never the same for two: { 7: "Phoenix", 8: "Wedding" }. */
export function eventCodes(events) {
  const out = {};
  const taken = new Set();
  (events || []).forEach((x) => {
    const words = String(x.name).trim().split(/\s+/);
    const tries = [words[0].slice(0, 8), words[0].slice(0, 6) + (words[1] ? " " + words[1][0] : ""), words[0].slice(0, 6) + " " + x.id];
    out[x.id] = tries.find((t) => !taken.has(t.toLowerCase())) || String(x.id);
    taken.add(out[x.id].toLowerCase());
  });
  return out;
}

/** An event's name, or "Event" when it isn't named (or isn't in this month's list). */
export const eventName = (id, events) => (id && (events || []).find((x) => x.id === id)?.name) || "Event";

/** Paid per event day, with no kiosk: on the roster only for events. */
export const eventOnly = (p) => p.offs === null && !p.kiosk_id;

/** Half a day at one kiosk and the other half at another: splitDay("E", 2, 1) → "M1,E2". */
export const splitDay = (shift, here, there) => (shift === "M" ? `M${here},E${there}` : `M${there},E${here}`);

/**
 * Choosing a shift here on a date that is `v`: { v, kept, instead }.
 *
 * Half a day here never takes away the other half at another kiosk, which would cost half a day's pay
 * unnoticed. `kept` is the kiosk the other half is at: where they already are for that half, or for the
 * full day, or — with the two halves changing places — for the half chosen here. `instead` is a kiosk
 * this shift moves them from. Half of a full day at a closed kiosk can't be kept: that is a new shift.
 * An event is kept the same way (`event`): half a day here, and the event. Choosing the full day here, or
 * a half that already has its other half at another kiosk, drops it (`noEvent`); a full day with an event
 * is its own choice ("F1,V").
 */
export function shiftHere(v, shift, kioskId, kiosks) {
  const was = parseDay(v);
  if (was && was.event) {
    const away = was.parts.filter((p) => p.kiosk !== kioskId && p.shift === shift).map((p) => p.kiosk);
    if (shift === "F") return { v: "F" + kioskId, kept: null, noEvent: true, instead: was.parts.filter((p) => p.kiosk !== kioskId).map((p) => p.kiosk) };
    const otherHalf = was.parts.find((p) => p.kiosk !== kioskId && p.shift !== shift);
    if (otherHalf) return { v: splitDay(shift, kioskId, otherHalf.kiosk), kept: otherHalf.kiosk, noEvent: true, instead: [] };
    return { v: shift + kioskId + ",V" + (was.eventId || ""), kept: null, event: true, instead: away };
  }
  const parts = was?.parts || [];
  const away = parts.filter((p) => p.kiosk !== kioskId);
  const open = (id) => !!kiosks.find((k) => k.id === id && k.active);
  if (shift === "F") return { v: "F" + kioskId, kept: null, instead: away.length ? away.map((p) => p.kiosk) : [] };
  const other = shift === "M" ? "E" : "M";
  const same = away.find((p) => p.shift === shift);
  const keep =
    away.find((p) => p.shift === other) ||
    away.find((p) => p.shift === "F" && open(p.kiosk)) ||
    (parts.some((p) => p.kiosk === kioskId && p.shift === other) && same && open(same.kiosk) ? same : null);
  const kept = keep ? keep.kiosk : null;
  return {
    v: kept ? splitDay(shift, kioskId, kept) : shift + kioskId,
    kept,
    instead: away.filter((p) => p.kiosk !== kept).map((p) => p.kiosk),
  };
}
export const withShift = (v, shift, kioskId, kiosks) => shiftHere(v, shift, kioskId, kiosks).v;

/**
 * The time someone with half a day at each of two kiosks would be at both: { from, to }, or null. It
 * happens when the morning at one ends after the evening at the other has started.
 */
export function overlap(v, kiosks) {
  const d = parseDay(v);
  if (!d || d.parts.length !== 2) return null;
  const at = (shift) => kiosks.find((k) => k.id === (d.parts.find((p) => p.shift === shift) || {}).kiosk);
  const m = at("M");
  const e = at("E");
  if (!m || !e) return null;
  const from = e.mid > m.open ? e.mid : m.open;
  const to = m.mid < e.close ? m.mid : e.close;
  return from < to ? { from, to } : null;
}

export const overlapWords = (o) => `times overlap ${fmtTime(o.from)} – ${fmtTime(o.to)}`;

// how much of a day off at the kiosk: 1, 0.5 for one half shift (with or without an event), 0
export function dayOff(v) {
  const d = parseDay(v);
  if (!d) return 0;
  if (d.off || (d.event && !d.parts.length)) return 1;
  return d.parts.length === 1 && d.parts[0].shift !== "F" ? 0.5 : 0;
}

export const isEvent = (v) => !!parseDay(v)?.event;

/**
 * Days off so far, and the dates past the paid ones — in the order the slip counts them: offs, days at an
 * event, half days, half days with an event. { used, over: { day: true } }
 */
export function offsUsed(list, offs) {
  const days = list.map(({ d, v }) => ({ d, off: dayOff(v), event: isEvent(v) })).filter((x) => x.off);
  const rank = (x) => (x.off === 1 ? 0 : 2) + (x.event ? 1 : 0);
  let left = offs === null ? Infinity : offs;
  const over = {};
  [...days].sort((a, b) => rank(a) - rank(b) || a.d - b.d).forEach(({ d, off }) => {
    if (left >= off) left -= off;
    else over[d] = true;
  });
  return { used: days.reduce((n, x) => n + x.off, 0), over };
}

// 1.5 → "1½"
export const halves = (n) => (n % 1 ? (Math.floor(n) || "") + "½" : String(n));

export function shiftHours(kiosk, shift) {
  if (!kiosk) return "";
  const from = shift === "E" ? kiosk.mid : kiosk.open;
  const to = shift === "M" ? kiosk.mid : kiosk.close;
  return `${fmtTime(from)} – ${fmtTime(to)}`;
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Every date of a month: [{ d: 1, wd: "Tue", dow: 2 }]. */
export function monthDates(month) {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => {
    const dow = new Date(Date.UTC(y, m - 1, i + 1)).getUTCDay();
    return { d: i + 1, wd: WD[dow], dow };
  });
}

/** The date in the month before that fell on the same weekday, four or five weeks earlier. */
export function copyFrom(month, d) {
  const prev = monthDates(shiftMonth(month, -1)).length;
  const four = d + prev - 28;
  return four <= prev ? four : four - 7;
}

/**
 * Who covers a kiosk on a date: { morning, evening, started }. `started` — someone works there, or all of
 * the kiosk's own people are filled in; before that the date is just not finished, not short of people.
 */
export function coverage(values, kioskId) {
  const out = { morning: false, evening: false, started: false };
  let own = 0;
  let blank = 0;
  values.forEach(({ v, own: mine }) => {
    const at = dayAt(v, kioskId);
    if (at.here === "F" || at.here === "M") out.morning = true;
    if (at.here === "F" || at.here === "E") out.evening = true;
    if (mine) own++;
    if (mine && at.blank) blank++;
  });
  out.started = out.morning || out.evening || (own > 0 && blank === 0);
  return out;
}

export const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "";

// names for the top of a column: first names, with an initial where two people share one
export function shortNames(people) {
  const first = people.map((p) => firstName(p.name));
  return people.map((p, i) => {
    const last = String(p.name || "").trim().split(/\s+/).slice(1).pop();
    return first.filter((x) => x === first[i]).length > 1 && last ? `${first[i]} ${last[0]}` : first[i];
  });
}

/** What a date says, in words: "Morning at Kondhwa and Evening at Kalyani Nagar", "Full at Kondhwa and Phoenix Expo". */
export function shiftWords(v, kiosks, events) {
  const d = parseDay(v);
  if (!d) return "not filled in";
  if (d.off) return "Off";
  const list = d.parts.map((x) => `${shiftOf(x.shift).label} at ${(kiosks.find((k) => k.id === x.kiosk) || { name: "another kiosk" }).name}`);
  const ev = d.eventId ? eventName(d.eventId, events) : list.length ? "an event" : "Event";
  return (d.event ? [...list, ev] : list).join(" and ");
}

/** Who is at an event on any of its dates this month, in the roster's order. */
export const peopleAt = (x, people, dates, month, valueOf) => people.filter((p) => eventDates(x, month, dates).some(({ d }) => eventIdOf(valueOf(p, d)) === x.id));

// what else someone at an event does that day: "and Full at Kondhwa", or "" when the event is all of it
function besides(v, kiosks) {
  const d = parseDay(v);
  if (!d || !d.parts.length) return "";
  const k = kiosks.find((x) => x.id === d.parts[0].kiosk);
  return `and ${shiftOf(d.parts[0].shift).label}${k ? " at " + k.name : ""}`;
}

/** Three letters for each kiosk, never the same for two: { 1: "Kon", 2: "Kal" }. */
export function kioskCodes(kiosks) {
  const out = {};
  const taken = new Set();
  kiosks.forEach((k) => {
    const letters = [...String(k.name).replace(/[^\p{L}\p{N}]/gu, "")];
    const two = letters.slice(0, 2).join("");
    const last = String(k.name).trim().split(/\s+/).pop()[0] || "";
    const tries = [letters.slice(0, 3).join(""), two + last, ...letters.slice(3).map((x) => two + x), two + k.id];
    out[k.id] = tries.find((t) => t && !taken.has(t.toLowerCase())) || String(k.id);
    taken.add(out[k.id].toLowerCase());
  });
  return out;
}

/**
 * One person's month in figures: days worked at each kiosk (a half shift is half a day), dates not filled
 * in, and dates whose times at two kiosks overlap. Their own kiosk comes first.
 */
export function personSummary(p, dates, valueOf, kiosks) {
  const days = {};
  let blank = 0;
  let overlaps = 0;
  let events = 0;
  dates.forEach(({ d }) => {
    if (d < p.from || d > p.to) return;
    if (isEvent(valueOf(p, d))) events++;
    const v = valueOf(p, d);
    const day = parseDay(v);
    if (!day) blank++;
    else day.parts.forEach((x) => (days[x.kiosk] = (days[x.kiosk] || 0) + (x.shift === "F" ? 1 : 0.5)));
    if (overlap(v, kiosks)) overlaps++;
  });
  return {
    blank,
    overlaps,
    events,
    kiosks: kiosks
      .filter((k) => days[k.id])
      .map((k) => ({ id: k.id, name: k.name, days: days[k.id] }))
      .sort((a, b) => (b.id === p.kiosk_id) - (a.id === p.kiosk_id)),
  };
}

/**
 * Who else is at a kiosk on a date, for someone changing one person's day: { list: ["Imran Full", …],
 * gap } — `gap` says which half nobody else covers.
 */
export function othersAt(people, person, d, kioskId, valueOf) {
  const names = shortNames(people);
  const list = [];
  const rest = [];
  people.forEach((p, i) => {
    if (p.id === person.id || d < p.from || d > p.to) return;
    const v = valueOf(p, d);
    const at = dayAt(v, kioskId);
    const own = p.kiosk_id === kioskId;
    rest.push({ v, own });
    if (at.here) list.push(`${names[i]} ${shiftOf(at.here).label}`);
    else if (own && at.off) list.push(`${names[i]} Off`);
    else if (own && at.event) list.push(`${names[i]} Event`);
  });
  const c = coverage(rest, kioskId);
  return { list, gap: !c.morning && !c.evening ? "nobody else" : !c.morning ? "nobody else in the morning" : !c.evening ? "nobody else in the evening" : "" };
}

/* ---------- the roster as text, for WhatsApp ---------- */

// one date in a kiosk's table: what they do here, else where they are
function cellText(v, kioskId, codes, employed) {
  if (!employed) return "";
  const at = dayAt(v, kioskId);
  if (at.blank) return "-";
  if (at.off) return "Off";
  if (at.here) return shiftOf(at.here).short;
  if (!at.away.length) return "Evnt";
  return "@" + (codes[at.away[0].kiosk] || "?");
}

// names cut to fit a column; two that would look the same keep the last name's initial: "SamK", "SamP"
function fitNames(people, width) {
  const cut = people.map((p) => firstName(p.name).slice(0, width));
  return people.map((p, i) => {
    if (cut.filter((x) => x === cut[i]).length === 1) return cut[i];
    const last = String(p.name || "").trim().split(/\s+/).slice(1).pop() || String(p.emp_no);
    return cut[i].slice(0, width - 1) + last[0];
  });
}

/** One kiosk's month in fixed-width columns. Narrow enough for a phone with up to four people. */
export function kioskText({ kiosk, kiosks, month, people, valueOf }) {
  const width = people.length <= 3 ? 7 : people.length === 4 ? 6 : 5;
  const codes = kioskCodes(kiosks);
  const names = fitNames(people, width - 1).map((n) => n.padEnd(width));
  const away = people.some((p) => monthDates(month).some(({ d }) => /^@/.test(cellText(valueOf(p, d), kiosk.id, codes, true))));
  const lines = monthDates(month).map(({ d, wd }) =>
    `${String(d).padStart(2)} ${wd} ${people.map((p) => cellText(valueOf(p, d), kiosk.id, codes, d >= p.from && d <= p.to).padEnd(width)).join("")}`.trimEnd(),
  );
  return [
    `${kiosk.name} Roster - ${monthLabel(month)}`,
    ...SHIFTS.map((s) => `${s.short.padEnd(4)} ${shiftHours(kiosk, s.key)}`),
    ...(away ? ["@    at another kiosk"] : []),
    "",
    `       ${names.join("")}`.trimEnd(),
    ...lines,
  ].join("\n");
}

// one person's date in words: "Full, 8:30 AM – 9:30 PM", "Phoenix Expo, Phoenix Marketcity, 11 AM – 10 PM"
function dayWords(v, person, kiosks, events) {
  const d = parseDay(v);
  if (!d) return "-";
  if (d.off) return "Off";
  const list = d.parts.map((p) => {
    const k = kiosks.find((x) => x.id === p.kiosk);
    return `${shiftOf(p.shift).label}, ${shiftHours(k, p.shift)}` + (p.kiosk === person.kiosk_id || !k ? "" : `, ${k.name}`);
  });
  const x = d.eventId && (events || []).find((e) => e.id === d.eventId);
  return (d.event ? [...list, x ? [x.name, x.place, x.time].filter(Boolean).join(", ") : "Event"] : list).join(" + ");
}

/** The dates someone is off, and at an event: { offs: ["5th"], events: ["12th"] }. */
export function offDates(person, dates, valueOf) {
  const pick = (fn) => dates.filter(({ d }) => fn(valueOf(person, d))).map(({ d }) => ordinal(d));
  return { offs: pick((v) => v === "O"), events: pick(isEvent) };
}

/** One person's month, a line a date. Someone paid per event day only has their event dates. */
export function personText({ person, kiosks, month, valueOf, events: list }) {
  const only = eventOnly(person);
  const dates = monthDates(month).filter(({ d }) => d >= person.from && d <= person.to && (!only || isEvent(valueOf(person, d))));
  const home = kiosks.find((k) => k.id === person.kiosk_id);
  const { offs, events } = offDates(person, dates, valueOf);
  return [
    `${person.name} Roster - ${monthLabel(month)}`,
    ...(home ? [home.name] : []),
    ...(person.offs === null ? [] : [`Off: ${offs.length ? offs.join(", ") : "none"}`]),
    ...(events.length ? [`Event: ${events.join(", ")}`] : only ? ["No events yet"] : []),
    "",
    ...dates.map(({ d, wd }) => `${wd} ${d}: ${dayWords(valueOf(person, d), person, kiosks, list)}`),
  ].join("\n");
}

/** One event's dates, a line a date with who is there. */
export function eventText({ event: x, kiosks, month, people, valueOf }) {
  const dates = eventDates(x, month, monthDates(month));
  return [
    `${x.name} Roster - ${monthLabel(month)}`,
    x.place,
    [eventDays(x), x.time].filter(Boolean).join(" · "),
    ...(x.notes ? [x.notes] : []),
    "",
    ...dates.map(({ d, wd }) => {
      const here = people.filter((p) => eventIdOf(valueOf(p, d)) === x.id).map((p) => {
        const more = besides(valueOf(p, d), kiosks);
        return firstName(p.name) + (more ? ` (${more})` : "");
      });
      return `${wd} ${d}: ${here.length ? here.join(", ") : "-"}`;
    }),
  ].join("\n");
}

/* ---------- and as a page to print ---------- */

export function kioskTable({ kiosk, kiosks, month, people, valueOf, events }) {
  return {
    title: `${kiosk.name} Roster – ${monthLabel(month)}`,
    lines: [SHIFTS.map((s) => `${s.label}: ${shiftHours(kiosk, s.key)}`).join("   ·   ")],
    head: ["Date", ...shortNames(people)],
    rows: monthDates(month).map(({ d, wd }) => [
      { text: `${d} ${wd}` },
      ...people.map((p) => {
        if (d < p.from || d > p.to) return { text: "" };
        const at = dayAt(valueOf(p, d), kiosk.id);
        if (at.blank) return { text: "" };
        if (at.off) return { text: "Off", tone: "off" };
        if (at.here) return { text: shiftOf(at.here).label + (at.event ? " + " + (at.eventId ? eventName(at.eventId, events) : "event") : ""), tone: at.here === "F" ? "" : "part" };
        if (!at.away.length) return { text: eventName(at.eventId, events), tone: "off" };
        const k = kiosks.find((x) => x.id === at.away[0].kiosk);
        return { text: k ? `at ${k.name}` : "", tone: "away" };
      }),
    ]),
  };
}

export function personTable({ person, kiosks, month, valueOf, events }) {
  const home = kiosks.find((k) => k.id === person.kiosk_id);
  const only = eventOnly(person);
  return {
    title: `${person.name} Roster – ${monthLabel(month)}`,
    lines: home ? [home.name] : [],
    head: ["Date", only ? "Event" : "Shift"],
    rows: monthDates(month)
      .filter(({ d }) => d >= person.from && d <= person.to && (!only || isEvent(valueOf(person, d))))
      .map(({ d, wd }) => {
        const v = valueOf(person, d);
        return [{ text: `${d} ${wd}` }, { text: v ? dayWords(v, person, kiosks, events) : "", tone: v === "O" ? "off" : "" }];
      }),
  };
}

/** One event's dates and who is at it, for printing. */
export function eventTable({ event: x, kiosks, month, people, valueOf }) {
  const here = peopleAt(x, people, monthDates(month), month, valueOf);
  return {
    title: `${x.name} Roster – ${monthLabel(month)}`,
    lines: [[x.place, eventDays(x), x.time].filter(Boolean).join("   ·   "), ...(x.notes ? [x.notes] : [])],
    head: ["Date", ...shortNames(here)],
    rows: eventDates(x, month, monthDates(month)).map(({ d, wd }) => [
      { text: `${d} ${wd}` },
      ...here.map((p) => {
        const v = valueOf(p, d);
        if (d < p.from || d > p.to || eventIdOf(v) !== x.id) return { text: "" };
        const more = besides(v, kiosks);
        return { text: more ? `Here, ${more}` : "Here", tone: "" };
      }),
    ]),
  };
}

/* ---------- changes not saved yet ---------- */

// { [employee id]: { [day]: { v, was, clash } } }, kept per month until saved, so leaving the screen
// or switching kiosk or month loses nothing
const KEY = "ge_roster_edits_";

export function loadEdits(month) {
  try {
    return JSON.parse(sessionStorage.getItem(KEY + month)) || {};
  } catch {
    return {};
  }
}

export function storeEdits(month, edits) {
  try {
    if (Object.keys(edits).length) sessionStorage.setItem(KEY + month, JSON.stringify(edits));
    else sessionStorage.removeItem(KEY + month);
  } catch {
    /* private mode — the changes still live on the screen */
  }
}

/** Other months with changes not saved yet. */
export function otherUnsaved(month) {
  try {
    return Object.keys(sessionStorage)
      .filter((k) => k.startsWith(KEY) && k !== KEY + month)
      .map((k) => k.slice(KEY.length))
      .sort();
  } catch {
    return [];
  }
}

/** A changed date put on top of the edits; back to what is saved, it is no edit at all. */
export function putEdit(edits, person, day, v) {
  const saved = person.days[day] || "";
  const mine = { ...(edits[person.id] || {}) };
  if (v === saved) delete mine[day];
  else mine[day] = { v, was: saved };
  const next = { ...edits, [person.id]: mine };
  if (!Object.keys(mine).length) delete next[person.id];
  return next;
}

/**
 * The edits against freshly loaded data. One that now matches what is saved is done; one whose date was
 * changed by someone else meanwhile is kept but marked, to be looked at before saving. Dates that can no
 * longer be filled in (the person left, or is off the roster) go.
 */
export function rebaseEdits(edits, data) {
  const next = {};
  Object.entries(edits).forEach(([id, mine]) => {
    const p = data.people.find((x) => x.id === Number(id));
    if (!p) return;
    Object.entries(mine).forEach(([day, e]) => {
      const now = p.days[day] || "";
      if (e.v === now || Number(day) < p.from || Number(day) > p.to) return;
      next[id] = next[id] || {};
      next[id][day] = now === e.was ? e : { v: e.v, was: now, clash: true };
    });
  });
  return next;
}

export const editList = (edits) =>
  Object.entries(edits).flatMap(([id, mine]) => Object.entries(mine).map(([day, e]) => ({ employee_id: Number(id), day: Number(day), v: e.v, was: e.was, clash: !!e.clash })));
