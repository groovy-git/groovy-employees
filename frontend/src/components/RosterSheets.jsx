import { useEffect, useState } from "react";
import { CalendarDays, ChevronRight, Copy, Download, MessageCircle, Minus, Plus, Printer, Share2, Trash2, Users } from "lucide-react";
import { useApp } from "../store";
import { fmtDateTime, monthLabel, plural } from "../lib/format";
import {
  SHIFTS, dayAt, dayOff, eventDates, eventIdOf, eventName, eventOnly, eventTable, eventText, eventWhere, firstName, halves, isEvent,
  isEventOnly, kioskTable, kioskText, overlap, overlapWords, parseDay, personTable, personText, shiftHere, shiftHours, shiftOf, shiftWords as words,
  splitDay, withEvent, withShift, withoutEvent,
} from "../lib/roster";
import { copyText, printHtml, tablePrintHtml, whatsappLink, whatsappText } from "../lib/print";
import { canSharePicture, copyPicture, eventPicture, kioskPicture, personPicture, rosterPicture, savePicture } from "../lib/rosterImage";
import { Chips, DateField, Field, Seg, Sheet } from "./ui";

/**
 * One date of one person. `onKiosk`, from a person's own month, lets the kiosk be chosen here too, and
 * `others` says who else is at it that day, which that screen can't show. `events` are the events on that
 * date: every choice with an event is at the one chosen among them (none listed: an event not named).
 */
export function CellSheet({ person, d, month, wd, v, edit, saved, kiosk, kiosks, used, others, events = [], allEvents = [], onKiosk, onClose, onPick }) {
  const current = eventIdOf(v);
  const [eventId, setEventId] = useState(() => (events.some((x) => x.id === current) ? current : events.length ? events[0].id : 0));
  const named = (next) => (isEvent(next) ? withEvent(next, eventId) : next);
  const evName = events.length ? eventName(eventId, events) : "";
  const at = dayAt(v, kiosk.id);
  // a closed kiosk only where they already have a shift
  const choice = kiosks.filter((k) => k.active || k.id === kiosk.id || (parseDay(v)?.parts || []).some((x) => x.kiosk === k.id));
  const closed = !kiosk.active;
  // what this date would come to as an off, a day at an event, or half a day with one
  const usesOff = (size) => {
    const total = used - dayOff(v) + size;
    if (person.offs === null) return "Not paid: they are paid for the days they work";
    return `Makes ${halves(total)} of ${halves(person.offs)} paid offs` + (total > person.offs ? `: ${halves(total - person.offs)} unpaid` : "");
  };
  const nameOf = (id) => (kiosks.find((k) => k.id === id) || { name: "another kiosk" }).name;
  const other = { M: "evening", E: "morning" };
  // `next` is what the date becomes; a shift at a closed kiosk is only offered if it is there already
  const option = (key, label, note, next, tone) => {
    const both = overlap(next, kiosks);
    return (
      <button key={key} type="button" className={"cal-opt" + (next === v ? " on" : "")} disabled={closed && !(next === "" || next === "O" || isEventOnly(next) || next === saved)} onClick={() => onPick(next)}>
        <span className={"sw rc-" + tone} />
        <span className="grow">
          {label}
          {note && <small>{note}</small>}
          {both && <small className="bad-text bold">⚠ {overlapWords(both)}</small>}
        </span>
      </button>
    );
  };
  const rows = [];
  const add = (key, label, note, next, tone) => rows.push({ key, label, note, next: named(next), tone });
  SHIFTS.forEach((s) => {
    const h = shiftHere(v, s.key, kiosk.id, kiosks);
    const from = h.instead.length ? ` · instead of ${h.instead.map(nameOf).join(" and ")}` : "";
    const pay = s.key === "F" ? "" : h.kept ? ` · with the ${other[s.key]} at ${nameOf(h.kept)}: full day` : h.event ? ` · and ${evName || "the event"}: half a day off` : " · half a day off";
    add(s.key, s.label, shiftHours(kiosk, s.key) + pay + from + (h.noEvent ? " · no event" : ""), h.v, s.key);
    // keeping the other half, or the event, is the usual wish; dropping it has to be asked for by name
    if (h.event) add(s.key + "-only", `${s.label} only`, `Half a day off · no event${h.instead.length ? " · nothing at " + h.instead.map(nameOf).join(" or ") : ""}`, s.key + kiosk.id, s.key);
    if (h.kept) add(s.key + "-only", `${s.label} only`, `Half a day off · nothing at ${[h.kept, ...h.instead].map(nameOf).join(" or ")}`, s.key + kiosk.id, s.key);
  });
  const shown = rows.map((r) => r.next);
  // a shift here and an event: the full day as well as the event, or half the day instead of it
  const withEvents = ["F", "M", "E"].map((s) => ({ key: "v" + s, shift: s, next: named(s + kiosk.id + ",V") })).filter((x) => !shown.includes(x.next));
  const splits = kiosks
    .filter((k) => k.id !== kiosk.id && k.active)
    .flatMap((k) => ["M", "E"].map((s) => ({ key: s + k.id, shift: s, k, next: splitDay(s, kiosk.id, k.id) })))
    .filter((x) => !shown.includes(x.next));
  return (
    <Sheet open onClose={onClose} title={`${person.name} · ${wd} ${d} ${monthLabel(month, true).split(" ")[0]}`}>
      {edit && edit.clash && (
        <div className="part-month small">
          Someone else changed this date to <b>{words(saved, kiosks, allEvents)}</b>. Yours: <b>{words(v, kiosks, allEvents)}</b>. Save keeps yours.{" "}
          <button className="link-btn" onClick={() => onPick(saved)}>Keep theirs</button>
        </div>
      )}
      {onKiosk && choice.length > 1 && <Chips value={kiosk.id} onChange={onKiosk} options={choice.map((k) => ({ value: k.id, label: k.name + (k.active ? "" : " (closed)") }))} />}
      {others && (
        <div className="small muted" style={{ margin: "2px 2px 8px" }}>
          <Users size={13} style={{ verticalAlign: "-2px" }} /> {others.list.length ? others.list.join(", ") : ""}
          {others.gap && <span className="bad-text"> {others.list.length ? "· " : ""}{others.list.length ? others.gap : others.gap[0].toUpperCase() + others.gap.slice(1) + " at " + kiosk.name}</span>}
        </div>
      )}
      {at.away.length > 0 && (
        <div className="part-month small">
          Now: <b>{words(v, kiosks, allEvents)}</b>
        </div>
      )}
      {closed && <div className="part-month small">{kiosk.name} is closed, so it can't be given new shifts.</div>}
      {rows.map((r) => option(r.key, r.label, r.note, r.next, r.tone))}
      {splits.length > 0 && !closed && (
        <>
          <div className="section-label" style={{ marginBottom: 2 }}>Half here, half at another kiosk</div>
          {splits.map((x) =>
            option(
              x.key,
              `${shiftOf(x.shift).label} here, ${other[x.shift]} at ${x.k.name}`,
              `${shiftHours(x.shift === "M" ? kiosk : x.k, "M")}, then ${shiftHours(x.shift === "M" ? x.k : kiosk, "E")} · full day`,
              x.next,
              x.shift,
            ),
          )}
        </>
      )}
      <div className="section-label" style={{ marginBottom: 2 }}>Off, or at an event</div>
      {option("O", "Off", usesOff(1), "O", "O")}
      {events.length > 0 && (
        <div style={{ margin: "6px 0 2px" }}>
          <div className="tiny muted" style={{ marginBottom: 4 }}>
            {events.length === 1 ? "The event on this date" : `Which event · ${events.length} on this date`}
          </div>
          <Chips value={eventId} onChange={setEventId} options={events.map((x) => ({ value: x.id, label: x.name }))} />
        </div>
      )}
      {option("V", evName ? `${evName}, instead of the kiosk` : "Event", person.offs === null ? "An event day" : `${usesOff(1)} · event pay`, named("V"), "V")}
      {!closed &&
        withEvents.map((x) =>
          option(
            x.key,
            `${x.shift === "F" ? "Full day" : shiftOf(x.shift).label} here, and ${evName || "an event"}`,
            `${shiftHours(kiosk, x.shift)} · ${x.shift === "F" ? "no day off" : "half a day off"} · event pay`,
            x.next,
            x.shift,
          ),
        )}
      {v && option("clear", "Clear this date", "", "", "blank")}
    </Sheet>
  );
}

/* ---------- events ---------- */

const sheetTitle = (person, wd, d, month) => `${person.name} · ${wd} ${d} ${monthLabel(month, true).split(" ")[0]}`;

// someone else changed the date meanwhile: theirs or yours
function Clash({ edit, saved, v, kiosks, events, onPick }) {
  if (!edit || !edit.clash) return null;
  return (
    <div className="part-month small">
      Someone else changed this date to <b>{words(saved, kiosks, events)}</b>. Yours: <b>{words(v, kiosks, events)}</b>. Save keeps yours.{" "}
      <button className="link-btn" onClick={() => onPick(saved)}>Keep theirs</button>
    </div>
  );
}

function Opt({ label, note, next, v, tone, onPick }) {
  return (
    <button type="button" className={"cal-opt" + (next === v ? " on" : "")} onClick={() => onPick(next)}>
      <span className={"sw rc-" + tone} />
      <span className="grow">
        {label}
        {note && <small>{note}</small>}
      </span>
    </button>
  );
}

/** One date of someone paid per event day, with no kiosk: which of that date's events, or none. */
export function EventDaySheet({ person, d, month, wd, v, edit, saved, kiosks, events, allEvents, onClose, onPick }) {
  const now = eventIdOf(v);
  return (
    <Sheet open onClose={onClose} title={sheetTitle(person, wd, d, month)}>
      <Clash edit={edit} saved={saved} v={v} kiosks={kiosks} events={allEvents} onPick={onPick} />
      {v && !events.some((x) => x.id === now) && (
        <div className="part-month small">
          Now: <b>{words(v, kiosks, allEvents)}</b>
        </div>
      )}
      {!events.length && <div className="part-month small">There is no event on this date. Add it under By event first.</div>}
      {events.map((x) => (
        <Opt key={x.id} label={x.name} note={[eventWhere(x), "event pay"].filter(Boolean).join(" · ")} next={"V" + x.id} v={v} tone="V" onPick={onPick} />
      ))}
      {v && <Opt label="Not working" note="Clears this date" next="" v={v} tone="blank" onPick={onPick} />}
    </Sheet>
  );
}

/**
 * One date of one person at one event. Someone paid per event day is there or not. Anyone else also says
 * what becomes of their day at `kiosk`: the event instead of it (a day off there), after a full day, or
 * with half of it — the same as the kiosk's own choices.
 */
export function EventCellSheet({ person, d, month, wd, v, edit, saved, event: x, kiosk, kiosks, used, allEvents, onClose, onPick }) {
  const day = parseDay(v);
  const here = !!day && day.eventId === x.id;
  const at = day && day.event && !here ? (day.eventId ? eventName(day.eventId, allEvents) : "an event") : "";
  const kioskStaff = !eventOnly(person) && kiosk;
  const usesOff = (size) => {
    if (person.offs === null) return "event pay";
    const total = used - dayOff(v) + size;
    return `Makes ${halves(total)} of ${halves(person.offs)} paid offs` + (total > person.offs ? `: ${halves(total - person.offs)} unpaid` : "") + " · event pay";
  };
  const rest = withoutEvent(v);
  const opt = (key, label, note, next, tone) => <Opt key={key} label={label} note={note} next={next} v={v} tone={tone} onPick={onPick} />;
  return (
    <Sheet open onClose={onClose} title={sheetTitle(person, wd, d, month)}>
      <Clash edit={edit} saved={saved} v={v} kiosks={kiosks} events={allEvents} onPick={onPick} />
      {v && !here && (
        <div className="part-month small">
          Now: <b>{words(v, kiosks, allEvents)}</b>
          {at ? `. This takes them off ${at}.` : ""}
        </div>
      )}
      {!kioskStaff
        ? opt("here", `At ${x.name}`, [eventWhere(x), "event pay"].filter(Boolean).join(" · "), "V" + x.id, "V")
        : [
            opt("V", `At ${x.name}, instead of the kiosk`, usesOff(1), "V" + x.id, "V"),
            ...(kiosk.active
              ? [
                  opt("F", `Full day at ${kiosk.name}, and ${x.name}`, `${shiftHours(kiosk, "F")} · no day off · event pay`, `F${kiosk.id},V${x.id}`, "F"),
                  ...["M", "E"].map((s) => opt(s, `${shiftOf(s).label} at ${kiosk.name}, and ${x.name}`, `${shiftHours(kiosk, s)} · half a day off · event pay`, `${s}${kiosk.id},V${x.id}`, s)),
                ]
              : []),
          ]}
      {here && opt("off", `Not at ${x.name}`, rest ? `Stays ${words(rest, kiosks)}` : "Clears this date", rest, "blank")}
    </Sheet>
  );
}

/** Add an event, or change one. `event` null: a new one, starting on `day`. */
export function EventSheet({ event, day, busy, onClose, onSave, onDelete }) {
  const [f, setF] = useState(() => (event ? { ...event } : { name: "", place: "", from: day, to: day, time: "", notes: "" }));
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const ready = f.name.trim() && f.place.trim() && f.from && f.to && f.to >= f.from;
  return (
    <Sheet
      open
      full
      onClose={onClose}
      title={event ? "Change the event" : "Add an event"}
      footer={
        <button className="btn block big" disabled={!ready || busy} onClick={() => onSave(f)}>
          {event ? "Save the event" : "Add the event"}
        </button>
      }
    >
      <Field label="Name">
        <input className="input" value={f.name} onChange={set("name")} placeholder="Phoenix Expo" maxLength={60} autoCapitalize="words" />
      </Field>
      <Field label="Where" hint="The place, so the salespeople know where to go">
        <input className="input" value={f.place} onChange={set("place")} placeholder="Phoenix Marketcity, Viman Nagar" maxLength={80} autoCapitalize="words" />
      </Field>
      <div className="grid-2">
        <Field label="First day">
          <DateField value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: !f.to || f.to < e.target.value ? e.target.value : f.to })} aria-label="First day" />
        </Field>
        <Field label="Last day">
          <DateField value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="Last day" />
        </Field>
      </div>
      <Field label="Timings" hint="Optional">
        <input className="input" value={f.time} onChange={set("time")} placeholder="11 AM – 10 PM" maxLength={40} />
      </Field>
      <Field label="Note" hint="Optional: a contact, the stall number…">
        <textarea className="input" rows={2} value={f.notes} onChange={set("notes")} maxLength={200} />
      </Field>
      {event && (
        <button className="btn secondary block mt" disabled={busy} onClick={onDelete}>
          <Trash2 size={18} /> Delete this event
        </button>
      )}
    </Sheet>
  );
}

/**
 * One person at one event on many dates. Someone with a kiosk says how: the event instead of the kiosk,
 * or after a full day there. Half days are chosen date by date.
 */
export function EventPersonSheet({ p, event: x, month, dates, kioskFor, valueOf, employed, onOpen, onClose, onFill }) {
  const days = eventDates(x, month, dates).filter(({ d }) => employed(p, d));
  const kioskStaff = !eventOnly(p);
  const [how, setHow] = useState("V");
  const [pick, setPick] = useState(() => days.filter(({ d }) => eventIdOf(valueOf(p, d)) !== x.id).map(({ d }) => d));
  const nextOf = (d) => {
    if (how === "V" || !kioskStaff) return "V" + x.id;
    const k = kioskFor(p, d);
    return k && k.active ? `F${k.id},V${x.id}` : null;
  };
  const changes = days
    .filter(({ d }) => pick.includes(d))
    .map(({ d }) => ({ person: p, d, v: nextOf(d) }))
    .filter((c) => c.v && c.v !== valueOf(p, c.d));
  const toggle = (d) => setPick(pick.includes(d) ? pick.filter((y) => y !== d) : [...pick, d]);
  return (
    <Sheet
      open
      full
      onClose={onClose}
      title={`${p.name} · ${x.name}`}
      footer={
        <button className="btn block big" disabled={!changes.length} onClick={() => onFill(changes)}>
          {changes.length ? `Put ${firstName(p.name)} at ${x.name} on ${plural("date", changes.length)}` : "No dates to change"}
        </button>
      }
    >
      {onOpen && (
        <button className="btn secondary block mb" onClick={onOpen}>
          <CalendarDays size={18} /> Open {firstName(p.name)}'s month
        </button>
      )}
      {kioskStaff && (
        <div className="field">
          <label>How</label>
          <Seg
            value={how}
            onChange={setHow}
            options={[
              { value: "V", label: "Instead of the kiosk" },
              { value: "F", label: "After a full day" },
            ]}
          />
          <div className="hint">{how === "V" ? "A day off at the kiosk, and event pay" : "The full day at their kiosk, and event pay: no day off"}</div>
        </div>
      )}
      <div className="field">
        <label>On these dates</label>
        <div className="week-pick" style={{ flexWrap: "wrap" }}>
          {days.map(({ d, wd }) => {
            const there = eventIdOf(valueOf(p, d)) === x.id;
            return (
              <button key={d} type="button" className={pick.includes(d) || there ? "on" : ""} aria-pressed={pick.includes(d) || there} disabled={there} onClick={() => toggle(d)} style={{ minWidth: 58 }}>
                {wd} {d}
              </button>
            );
          })}
        </div>
        <div className="hint">Dates they are already at {x.name} stay as they are. A date at another event moves here.</div>
      </div>
    </Sheet>
  );
}

/* ---------- one person: fill many dates, their offs, their own roster ---------- */

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const WEEK_NAMES = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/** Paid offs this month: used, how many there are, and — for an admin — changing that for this month. */
export function OffsCard({ p, used, month, admin, onOffs }) {
  return (
    <div className="card mb">
      <div className="row between">
        <div>
          <div className="bold">
            Off {halves(used)} of {halves(p.offs)} in {monthLabel(month)}
          </div>
          <div className="tiny muted">
            {used > p.offs ? `${halves(used - p.offs)} unpaid` : used < p.offs ? `${halves(p.offs - used)} not taken so far` : "All paid offs used"}
            {p.offs_own !== "" ? ` · usually ${halves(p.offs_usual)}` : ""}
          </div>
        </div>
        {admin && (
          <div className="row" style={{ gap: 4 }}>
            <button className="icon-btn soft" disabled={p.offs <= 0} onClick={() => onOffs(String(Math.max(0, p.offs - 1)))} aria-label="One paid off less this month">
              <Minus size={18} />
            </button>
            <button className="icon-btn soft" disabled={p.offs >= 31} onClick={() => onOffs(String(p.offs + 1))} aria-label="One paid off more this month">
              <Plus size={18} />
            </button>
          </div>
        )}
      </div>
      {admin && (
        <div className="tiny muted" style={{ marginTop: 6 }}>
          Changes paid offs for this month only. The usual number is on their profile.{" "}
          {p.offs_own !== "" && (
            <button className="link-btn" style={{ padding: 0, fontSize: "inherit" }} onClick={() => onOffs("")}>
              Back to {halves(p.offs_usual)}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Many dates of one person at once. From the kiosk's grid it also has their offs and the way to their own
 * month (`onOpen`); from that month it has the kiosk to choose (`onKiosk`).
 */
export function PersonSheet({ p, admin, month, dates, kiosk, kiosks, used, valueOf, employed, onKiosk, onOpen, onClose, onFill, onOffs, onShare }) {
  const [shift, setShift] = useState("F");
  const [from, setFrom] = useState(p.from);
  const [to, setTo] = useState(p.to);
  const [week, setWeek] = useState(WEEK);
  const [blankOnly, setBlankOnly] = useState(true);
  const [there, setThere] = useState(0); // the kiosk for the other half of the day, if any
  useEffect(() => setThere(0), [kiosk.id]);
  const elsewhere = kiosks.filter((k) => k.id !== kiosk.id && k.active);
  const half = shift === "M" || shift === "E";
  const toggle = (w) => setWeek(week.includes(w) ? week.filter((x) => x !== w) : [...week, w]);

  const changes = dates
    .filter(({ d, dow }) => employed(p, d) && d >= from && d <= to && week.includes(dow))
    .filter(({ d }) => !blankOnly || !valueOf(p, d))
    .map(({ d }) => ({ person: p, d, v: shift === "O" || shift === "V" ? shift : shift === "X" ? "" : half && there ? splitDay(shift, kiosk.id, there) : withShift(valueOf(p, d), shift, kiosk.id, kiosks) }))
    .filter((c) => c.v !== valueOf(p, c.d));
  // what that comes to, so a half day off or an overlap is never a surprise
  const halfDays = changes.filter((c) => dayOff(c.v) === 0.5).length;
  const runIn = changes.map((c) => overlap(c.v, kiosks)).find(Boolean);
  const keeping = half && !there ? changes.filter((c) => dayOff(c.v) === 0).length : 0;
  const withEvent = half ? changes.filter((c) => isEvent(c.v)).length : 0;

  const days = dates.filter(({ d }) => employed(p, d));
  const pickDay = (label, value, set) => (
    <Field label={label}>
      <select className="input" value={value} onChange={(e) => set(Number(e.target.value))}>
        {days.map(({ d, wd }) => (
          <option key={d} value={d}>
            {wd} {d}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <Sheet
      open
      full
      onClose={onClose}
      title={p.name}
      headerRight={
        <button className="icon-btn" onClick={onShare} aria-label={`Share ${p.name}'s roster`}>
          <Share2 size={20} />
        </button>
      }
      footer={
        <button className="btn block big" disabled={!changes.length} onClick={() => onFill(changes)}>
          {changes.length ? `${shift === "X" ? "Clear" : "Fill"} ${plural("date", changes.length)}` : "No dates to fill"}
        </button>
      }
    >
      {onOpen && (
        <button className="btn secondary block mb" onClick={onOpen}>
          <CalendarDays size={18} /> Open {firstName(p.name)}'s month
        </button>
      )}
      {onOpen && p.offs !== null && <OffsCard p={p} used={used} month={month} admin={admin} onOffs={onOffs} />}
      {onKiosk && kiosks.filter((k) => k.active).length > 1 && (
        <div className="field">
          <label>At</label>
          <Chips value={kiosk.id} onChange={onKiosk} options={kiosks.filter((k) => k.active || k.id === kiosk.id).map((k) => ({ value: k.id, label: k.name + (k.active ? "" : " (closed)") }))} />
        </div>
      )}

      <div className="field">
        <label>Fill with</label>
        <Seg
          wrap
          value={shift}
          onChange={setShift}
          options={[...(kiosk.active ? SHIFTS.map((s) => ({ value: s.key, label: s.label })) : []), { value: "O", label: "Off" }, { value: "V", label: "Event" }, { value: "X", label: "Clear" }]}
        />
        <div className="hint">{shift === "O" ? "A day off" : shift === "V" ? "At an event instead of the kiosk: a day off there, and event pay" : shift === "X" ? "Empties the dates" : `${kiosk.name}, ${shiftHours(kiosk, shift)}`}</div>
      </div>
      {half && elsewhere.length > 0 && (
        <Field label={shift === "M" ? "Evening of the same day" : "Morning of the same day"}>
          <select className="input" value={there} onChange={(e) => setThere(Number(e.target.value))}>
            <option value={0}>Not at another kiosk</option>
            {elsewhere.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}, {shiftHours(k, shift === "M" ? "E" : "M")}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="grid-2">
        {pickDay("From", from, setFrom)}
        {pickDay("To", to, setTo)}
      </div>
      <div className="field">
        <label>On these days</label>
        <div className="week-pick">
          {WEEK.map((w) => (
            <button key={w} type="button" className={week.includes(w) ? "on" : ""} aria-pressed={week.includes(w)} onClick={() => toggle(w)}>
              {WEEK_NAMES[w]}
            </button>
          ))}
        </div>
      </div>
      <label className="row" style={{ minHeight: 44 }}>
        <input type="checkbox" checked={shift !== "X" && blankOnly} disabled={shift === "X"} onChange={(e) => setBlankOnly(e.target.checked)} style={{ width: 22, height: 22, accentColor: "var(--brown)", flex: "none" }} />
        <span>Only dates not filled in yet</span>
      </label>
      {half && changes.length > 0 && (
        <div className="days-sum small">
          {halfDays > 0 && <span>{plural("half day", halfDays)} off</span>}
          {changes.length - halfDays > 0 && <span>{plural("full day", changes.length - halfDays)}</span>}
          {keeping > 0 && <span>{plural("date", keeping)} keep the other half at another kiosk</span>}
          {withEvent > 0 && <span>{plural("date", withEvent)} keep their event</span>}
          {runIn && <span className="bad-text bold">⚠ {overlapWords(runIn)}</span>}
        </div>
      )}
    </Sheet>
  );
}

/* ---------- sharing what is saved ---------- */

/**
 * `what` is "kiosk", "event" (the one in `event`) or a person's id. `order` is whose roster comes after
 * whose, for sending everyone their own. `mobiles` is an admin's: { id: number }, null while it is being
 * fetched. A manager's app has none.
 */
export function ShareSheet({ what, data, month, kiosk, event, people, order, admin, mobiles, onNext, onClose }) {
  const { toast, settings } = useApp();
  const [pic, setPic] = useState(null);
  const [failed, setFailed] = useState(false);
  const [asText, setAsText] = useState(false);
  const atEvent = what === "event";
  const person = what === "kiosk" || atEvent ? null : data.people.find((p) => p.id === what);
  const valueOf = (p, d) => p.days[d] || "";
  const events = data.events || [];
  const args = person
    ? { person, kiosks: data.kiosks, month, valueOf, events }
    : atEvent
      ? { event, kiosks: data.kiosks, month, people: data.people, valueOf }
      : { kiosk, kiosks: data.kiosks, month, people, valueOf, events };
  const text = person ? personText(args) : atEvent ? eventText(args) : kioskText(args);
  const name = person ? person.name : atEvent ? event.name : kiosk.name;
  const title = `${name} · ${monthLabel(month)}`;
  // the kiosk's table needs a fixed-width face on WhatsApp; one person's list and an event's are plain lines
  const message = person || atEvent ? text : whatsappText(text);
  const at = person ? order.findIndex((p) => p.id === person.id) : -1;
  const next = person ? order[at + 1] : null;
  const mobile = person && mobiles ? String(mobiles[person.id] || "") : "";
  const canMessage = mobile.replace(/\D/g, "").length >= 10;

  // the picture is made as soon as this opens: a phone only lets a share start right inside the tap
  useEffect(() => {
    let live = true;
    let made = null;
    setPic(null); // never the last one's while the next is made
    rosterPicture(
      person ? personPicture(args) : atEvent ? eventPicture(args) : kioskPicture(args),
      { left: settings.business_name || "", right: data.updated_at ? `Last saved ${fmtDateTime(data.updated_at)}` : "" },
      `${name}-${month}`,
    )
      .then((p) => {
        made = p;
        if (live) setPic(p);
        else URL.revokeObjectURL(p.url);
      })
      .catch(() => live && (setFailed(true), setAsText(true)));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made.url);
    };
  }, [what]); // eslint-disable-line react-hooks/exhaustive-deps

  // a phone: its share menu, with WhatsApp in it. A computer: copied, to paste into the chat.
  const phone = window.matchMedia("(pointer: coarse)").matches;
  const direct = phone && pic && canSharePicture(pic.file);
  const save = (why) => {
    savePicture(pic);
    toast(why, "success", 5000);
  };
  const send = async () => {
    if (direct) {
      try {
        await navigator.share({ files: [pic.file] });
      } catch (ex) {
        if (ex.name !== "AbortError") save("Picture saved. Attach it in WhatsApp.");
      }
      return;
    }
    if (!phone && (await copyPicture(pic.file))) toast("Picture copied. Open the chat in WhatsApp and press Ctrl+V.", "success", 5000);
    else save("Picture saved. Attach it in WhatsApp.");
  };

  return (
    <Sheet
      open
      full
      onClose={onClose}
      title={title}
      footer={
        person && order.length > 1 ? (
          next ? (
            <button className="btn secondary block" onClick={() => onNext(next.id)}>
              Next: {firstName(next.name)} ({at + 2} of {order.length}) <ChevronRight size={18} />
            </button>
          ) : (
            <div className="small muted center">That was the last of {order.length}.</div>
          )
        ) : null
      }
    >
      <button className="btn wa block" disabled={!pic} onClick={send}>
        <MessageCircle size={18} /> WhatsApp{person ? " picture" : ""}
      </button>
      <div className="grid-2" style={{ marginTop: 10 }}>
        <button className="btn secondary" onClick={() => printHtml(tablePrintHtml(person ? personTable(args) : atEvent ? eventTable(args) : kioskTable(args)))}>
          <Printer size={18} /> Print
        </button>
        <button className="btn secondary" disabled={!pic} onClick={() => save("Picture saved")}>
          <Download size={18} /> Save picture
        </button>
      </div>
      <div className="tiny muted" style={{ margin: "6px 0 10px" }}>
        {failed
          ? "The picture couldn't be made on this device, so here is the roster as text."
          : direct || !pic
            ? `Sends this picture. Choose WhatsApp in the menu that opens, then ${person ? firstName(person.name) + "'s chat" : "the chat or group"}.`
            : phone
              ? "Saves this picture, for you to attach in WhatsApp."
              : "Copies this picture, for you to paste into the chat in WhatsApp."}
      </div>
      {person && admin && (
        <div style={{ marginBottom: 10 }}>
          {canMessage ? (
            <a className="btn secondary block" href={whatsappLink(mobile, text)} target="_blank" rel="noreferrer">
              <MessageCircle size={18} /> Message {firstName(person.name)} (text)
            </a>
          ) : (
            <button className="btn secondary block" disabled>
              <MessageCircle size={18} /> Message {firstName(person.name)} (text)
            </button>
          )}
          <div className="tiny muted" style={{ marginTop: 4 }}>
            {!mobiles ? "Looking up the mobile number…" : canMessage ? `Opens ${firstName(person.name)}'s own chat with the roster as text.` : mobile ? "The mobile number on their profile isn't complete." : "There is no mobile number on their profile."}
          </div>
        </div>
      )}
      {!person && order.length > 0 && (
        <button className="btn secondary block" style={{ marginBottom: 10 }} onClick={() => onNext(order[0].id)}>
          <Users size={18} /> Send each person their own
        </button>
      )}
      {pic ? <img className="roster-pic" src={pic.url} width={pic.width} height={pic.height} alt={`Roster: ${title}`} /> : !failed && <div className="skeleton" style={{ height: 420 }} />}
      {!failed && (
        <button className="link-btn" style={{ marginTop: 10 }} onClick={() => setAsText(!asText)}>
          {asText ? "Hide the text" : "Send as text instead"}
        </button>
      )}
      {asText && (
        <>
          <div className="grid-2 mb" style={{ marginTop: 6 }}>
            <a className="btn secondary" href={whatsappLink("", message)} target="_blank" rel="noreferrer">
              <MessageCircle size={18} /> Text
            </a>
            <button className="btn secondary" onClick={async () => ((await copyText(message)) ? toast("Roster copied", "success") : toast("Couldn't copy — select the text below and copy it by hand", "warn", 4000))}>
              <Copy size={18} /> Copy text
            </button>
          </div>
          <pre className="slip-text">{text}</pre>
        </>
      )}
    </Sheet>
  );
}
