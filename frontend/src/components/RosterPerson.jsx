import { AlertTriangle, CalendarRange, CopyPlus, Minus, Plus, Share2, Users } from "lucide-react";
import { monthLabel, plural } from "../lib/format";
import { dayOff, eventCodes, eventOnly, firstName, halves, kioskCodes, overlap, overlapWords, parseDay, personSummary, shiftHours, shiftOf, shiftWords } from "../lib/roster";
import { Chips, Empty } from "./ui";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/**
 * One person's month as a calendar, whatever kiosks they work at: the whole month on one screen, a tap
 * on a date to change it. The boxes look like the kiosk's, with a short code where it isn't their own,
 * and the event's short name on a day at one. Someone paid per event day, with no kiosk, only has events.
 */
export default function RosterPerson({ p, people, names, unsaved, dates, month, today, kiosks, events, valueOf, editOf, employed, offs, admin, dirty, loading, onWho, onDay, onFill, onCopy, onShare, onOffs }) {
  if (!p) return <Empty icon={Users} title="Nobody on the roster" text={admin ? "Choose a kiosk on each salesperson's profile to put them on the roster. Those paid per event day are on it by themselves." : "Ask an admin to choose a kiosk on each salesperson's profile."} />;
  const codes = kioskCodes(kiosks);
  const evCodes = eventCodes(events);
  const home = kiosks.find((k) => k.id === p.kiosk_id);
  const only = eventOnly(p);
  const sum = personSummary(p, dates, valueOf, kiosks);
  const lead = (dates[0].dow + 6) % 7; // weeks start on Monday
  const first = firstName(p.name);
  const usedEvents = (events || []).filter((x) => dates.some(({ d }) => parseDay(valueOf(p, d))?.eventId === x.id));

  return (
    <>
      <div className="mt">
        <Chips value={p.id} onChange={onWho} options={people.map((x, i) => ({ value: x.id, label: names[i] + (unsaved[x.id] ? " •" : "") }))} />
      </div>
      <div className="mt">
        {/* one line, so that the whole month fits under it */}
        {p.offs !== null && (
          <div className="row between" style={{ gap: 8, minHeight: 40 }}>
            <div>
              <span className="bold">
                Off {halves(offs.used)} of {halves(p.offs)}
              </span>{" "}
              <span className={"small " + (offs.used > p.offs ? "bad-text" : "muted")}>
                {offs.used > p.offs ? `${halves(offs.used - p.offs)} unpaid` : offs.used < p.offs ? `${halves(p.offs - offs.used)} not taken` : "all used"}
              </span>
              {admin && p.offs_own !== "" && (
                <div className="tiny muted">
                  Changed for this month.{" "}
                  <button className="link-btn" style={{ padding: 0, fontSize: "inherit" }} onClick={() => onOffs("")}>
                    Back to {halves(p.offs_usual)}
                  </button>
                </div>
              )}
            </div>
            {admin && (
              <div className="row" style={{ gap: 6 }}>
                <span className="tiny muted">Paid offs</span>
                <button className="icon-btn soft sm" disabled={p.offs <= 0} onClick={() => onOffs(String(Math.max(0, p.offs - 1)))} aria-label="One paid off less this month">
                  <Minus size={16} />
                </button>
                <button className="icon-btn soft sm" disabled={p.offs >= 31} onClick={() => onOffs(String(p.offs + 1))} aria-label="One paid off more this month">
                  <Plus size={16} />
                </button>
              </div>
            )}
          </div>
        )}
        <div className="small">
          {sum.overlaps > 0 && (
            <div className="bad-text bold">
              <AlertTriangle size={14} style={{ verticalAlign: "-2px" }} /> {plural("date", sum.overlaps)} with overlapping times at two kiosks
            </div>
          )}
          <div className="muted">
            {only
              ? ["Paid per event day", sum.events ? plural("event day", sum.events) : "no event days yet"].join(" · ")
              : [...(home ? (home.active ? [] : [`${home.name} is closed`]) : ["No kiosk on their profile"]), ...sum.kiosks.map((k) => `${k.name} ${plural("day", k.days).replace(String(k.days), halves(k.days))}`), ...(sum.events ? [plural("event", sum.events)] : []), sum.blank ? `${plural("date", sum.blank)} not filled in` : "every date filled in"].join(" · ")}
          </div>
        </div>
      </div>

      <div className="pcal mt" role="grid" aria-label={`${p.name}, ${monthLabel(month)}`}>
        {WEEKDAYS.map((w) => (
          <div key={w} className="wd">
            {w}
          </div>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <div key={"x" + i} />
        ))}
        {dates.map(({ d, dow }) => (
          <DayBox
            key={d}
            p={p}
            d={d}
            sunday={dow === 0}
            today={today === `${month}-${String(d).padStart(2, "0")}`}
            v={valueOf(p, d)}
            edit={editOf(p, d)}
            over={offs.over[d]}
            employed={employed(p, d)}
            kiosks={kiosks}
            codes={codes}
            evCodes={evCodes}
            events={events}
            onTap={() => onDay(d)}
          />
        ))}
      </div>

      <div className="roster-legend small">
        {home &&
          ["F", "M", "E"].map((s) => (
            <span key={s}>
              <span className={"sw rc-" + s} /> {shiftOf(s).label} {shiftHours(home, s)}
            </span>
          ))}
        {!only && (
          <span>
            <span className="sw rc-O" /> Off
          </span>
        )}
        <span>
          <span className="sw rc-V" /> Event
        </span>
        {usedEvents.map((x) => (
          <span key={"e" + x.id}>
            <b>{evCodes[x.id]}</b> {x.name}
          </span>
        ))}
        {sum.kiosks
          .filter((k) => k.id !== p.kiosk_id)
          .map((k) => (
            <span key={k.id}>
              <b>{codes[k.id]}</b> {k.name}
            </span>
          ))}
      </div>

      {!only && (
        <div className="grid-2 mt">
          <button className="btn secondary small" onClick={onFill}>
            <CalendarRange size={16} /> Fill many dates
          </button>
          <button className="btn secondary small" onClick={onCopy} disabled={loading}>
            <CopyPlus size={16} /> Copy last month
          </button>
        </div>
      )}
      {!dirty && (
        <button className="btn block mt" onClick={onShare}>
          <Share2 size={18} /> Share with {first}
        </button>
      )}
      <div className="tiny muted center mt">
        {only ? "Tap a date to choose the event that day. Many dates at once: By event, tap their name." : "A half shift counts as half a day off. A full day and an event is event pay, no day off."}
      </div>
    </>
  );
}

/** One date of a person's month. Also a salesperson's own calendar, where `changed` marks a date changed since they last looked. */
export function DayBox({ p, d, sunday, today, v, edit, over, changed, readOnly, employed, kiosks, codes, evCodes, events, onTap }) {
  const num = <span className={"n" + (sunday ? " sun" : "")}>{d}</span>;
  if (!employed)
    return (
      <div className="rc rc-out pc" title="Not employed">
        {num}
      </div>
    );
  const day = parseDay(v);
  const split = !!day && day.parts.length === 2;
  const both = overlap(v, kiosks);
  const event = !!day && day.event && !day.parts.length;
  const label = !day ? "" : day.off ? "Off" : event ? "Event" : split ? "M+E" : shiftOf(day.parts[0].shift).short;
  const tone = !day ? "blank" : day.off ? "O" : event ? "V" : split ? "F" : day.parts[0].shift;
  // the kiosks that aren't their own; for a split day with neither their own, both. And the event's name.
  const ev = day && day.event ? (day.eventId && evCodes[day.eventId]) || "" : "";
  const away = day ? day.parts.filter((x) => x.kiosk !== p.kiosk_id).map((x) => codes[x.kiosk] || "?") : [];
  const below = [away.join("/"), day && day.event && day.parts.length ? "+" + (ev || "Ev") : event ? ev : ""].filter(Boolean).join(" ");
  return (
    <button
      type="button"
      className={`rc rc-${tone} pc` + (over ? " over" : "") + (edit ? " edited" : "") + (edit && edit.clash ? " clash" : "") + (changed ? " changed" : "") + (today ? " today" : "")}
      onClick={onTap}
      aria-label={`${d}: ${shiftWords(v, kiosks, events)}${both ? ", " + overlapWords(both) : ""}${over ? (dayOff(v) === 1 ? ", unpaid" : ", unpaid half day") : ""}${edit ? ", not saved" : ""}${changed ? ", changed" : ""}`}
    >
      {num}
      {label || (readOnly ? "" : <Plus size={13} />)}
      {(below || both) && (
        <small className={"ellipsis" + (both ? " bad-text" : "")}>
          {both ? "⚠" : ""}
          {below}
        </small>
      )}
      {over && !below && <small>unpaid</small>}
    </button>
  );
}
