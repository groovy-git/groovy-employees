import { AlertTriangle, CalendarRange, CopyPlus, Minus, Plus, Share2, Users } from "lucide-react";
import { monthLabel, plural } from "../lib/format";
import { dayOff, firstName, halves, kioskCodes, overlap, overlapWords, parseDay, personSummary, shiftHours, shiftOf, shiftWords } from "../lib/roster";
import { Chips, Empty } from "./ui";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/**
 * One person's month as a calendar, whatever kiosks they work at: the whole month on one screen, a tap
 * on a date to change it. The boxes look like the kiosk's, with a short code where it isn't their own.
 */
export default function RosterPerson({ p, people, names, unsaved, dates, month, today, kiosks, valueOf, editOf, employed, offs, admin, dirty, loading, onWho, onDay, onFill, onCopy, onShare, onOffs }) {
  if (!p) return <Empty icon={Users} title="Nobody on the roster" text={admin ? "Choose a kiosk on each salesperson's profile to put them on the roster." : "Ask an admin to choose a kiosk on each salesperson's profile."} />;
  const codes = kioskCodes(kiosks);
  const home = kiosks.find((k) => k.id === p.kiosk_id);
  const sum = personSummary(p, dates, valueOf, kiosks);
  const lead = (dates[0].dow + 6) % 7; // weeks start on Monday
  const first = firstName(p.name);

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
            {[...(home ? (home.active ? [] : [`${home.name} is closed`]) : ["No kiosk on their profile"]), ...sum.kiosks.map((k) => `${k.name} ${plural("day", k.days).replace(String(k.days), halves(k.days))}`), ...(sum.events ? [plural("event", sum.events)] : []), sum.blank ? `${plural("date", sum.blank)} not filled in` : "every date filled in"].join(" · ")}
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
        <span>
          <span className="sw rc-O" /> Off
        </span>
        <span>
          <span className="sw rc-V" /> Event
        </span>
        {sum.kiosks
          .filter((k) => k.id !== p.kiosk_id)
          .map((k) => (
            <span key={k.id}>
              <b>{codes[k.id]}</b> {k.name}
            </span>
          ))}
      </div>

      <div className="grid-2 mt">
        <button className="btn secondary small" onClick={onFill}>
          <CalendarRange size={16} /> Fill many dates
        </button>
        <button className="btn secondary small" onClick={onCopy} disabled={loading}>
          <CopyPlus size={16} /> Copy last month
        </button>
      </div>
      {!dirty && (
        <button className="btn block mt" onClick={onShare}>
          <Share2 size={18} /> Share with {first}
        </button>
      )}
      <div className="tiny muted center mt">A half shift counts as half a day off.</div>
    </>
  );
}

function DayBox({ p, d, sunday, today, v, edit, over, employed, kiosks, codes, onTap }) {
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
  // the kiosks that aren't their own; for a split day with neither their own, both
  const away = day ? day.parts.filter((x) => x.kiosk !== p.kiosk_id).map((x) => codes[x.kiosk] || "?").concat(day.event && day.parts.length ? ["+Ev"] : []) : [];
  return (
    <button
      type="button"
      className={`rc rc-${tone} pc` + (over ? " over" : "") + (edit ? " edited" : "") + (edit && edit.clash ? " clash" : "") + (today ? " today" : "")}
      onClick={onTap}
      aria-label={`${d}: ${shiftWords(v, kiosks)}${both ? ", " + overlapWords(both) : ""}${over ? (dayOff(v) === 1 ? ", unpaid" : ", unpaid half day") : ""}${edit ? ", not saved" : ""}`}
    >
      {num}
      {label || <Plus size={13} />}
      {(away.length > 0 || both) && (
        <small className={both ? "bad-text" : ""}>
          {both ? "⚠" : ""}
          {away.join("/").replace("/+Ev", "+Ev")}
        </small>
      )}
      {over && !away.length && <small>unpaid</small>}
    </button>
  );
}
