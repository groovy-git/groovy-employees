import { useEffect, useState } from "react";
import { Seg, Sheet } from "./ui";
import { DAY_KINDS, MARKS, daysLabel, kindOf, markParts, markShort, markWords, marksToCounts, offProblem, ordinal, setKind, setPaid, settleMarks, swapped } from "../lib/slip";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * The slip's month as a calendar: tap a date, then say what it was. An off is paid while a paid one is
 * left; Paid | Unpaid changes that, and swaps it with another date so that the rules always hold (the
 * number of paid offs, and paid ones used first). A day at an event instead of the kiosk is an off there
 * and an event day. Someone paid per event day only has event days. Dates outside `from`–`to` (before
 * they joined, after their last working day) can't be marked. `onDone` gets the marks:
 * { "2": "paid", "5": "unpaid+event" }.
 */
export default function DaysCalendar({ open, month, monthLabel, marks, paidHolidays, eventPaid, from = 1, to = 31, onClose, onDone }) {
  const paid = Number(paidHolidays) || 0;
  // marks from before the number of paid offs changed may break the rules: put right as it opens
  const start = () => (eventPaid ? marks || {} : settleMarks(marks || {}, paid));
  const [m, setM] = useState(start);
  const [sel, setSel] = useState(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!open) return;
    const next = start();
    setM(next);
    setSel(null);
    setNote(swapped(marks || {}, next).length ? `Put right for ${paid} paid off${paid === 1 ? "" : "s"}.` : "");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;

  const y = Number(month.slice(0, 4));
  const mo = Number(month.slice(5, 7));
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() + 6) % 7; // weeks start on Monday
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];

  const c = marksToCounts(m);
  const problem = eventPaid ? null : offProblem(c, paid);
  const used = c.paidOff + c.paidHalf / 2;
  const unpaid = c.unpaidOff + c.unpaidHalf / 2;

  // a change, and what else it changed: "19th becomes paid."
  const change = (next, day) => {
    setNote(
      swapped(m, next)
        .filter((x) => x.day !== day)
        .map((x) => `${ordinal(x.day)} becomes ${x.paid ? "paid" : "unpaid"}.`)
        .join(" "),
    );
    setM(next);
  };
  const choose = (day, kind) => {
    if (!eventPaid) return change(setKind(m, day, kind, paid), day);
    const next = { ...m };
    if (kind === "extra") next[day] = "event";
    else delete next[day];
    setM(next);
  };
  const choosePaid = (day, wantPaid) => {
    const next = setPaid(m, day, wantPaid, paid);
    const got = !/^unpaid/.test(next[day]);
    if (got !== wantPaid) return setNote(wantPaid ? "There is no paid off to use for it." : "There are paid offs left, and those are used first.");
    change(next, day);
  };

  const summary = [
    !eventPaid && (paid ? `Paid ${used} of ${paid}` : "No paid holidays"),
    !eventPaid && unpaid > 0 && `Unpaid ${daysLabel(unpaid)}`,
    c.event > 0 && `Event days ${c.event}`,
  ].filter(Boolean);

  const kinds = eventPaid ? DAY_KINDS.filter((k) => k.key === "extra").map((k) => ({ ...k, label: "Event day", hint: "" })) : DAY_KINDS;
  const parts = sel ? markParts(m[sel]) : null;

  return (
    <Sheet
      open
      full
      onClose={onClose}
      title={`Dates · ${monthLabel}`}
      footer={
        <div className="grid-2">
          <button
            className="btn secondary"
            disabled={!Object.keys(m).length}
            onClick={() => {
              setM({});
              setSel(null);
              setNote("");
            }}
          >
            Clear all
          </button>
          <button className="btn" disabled={!!problem} onClick={() => onDone(m)}>
            Done
          </button>
        </div>
      }
    >
      <div className="cal" role="grid" aria-label={monthLabel}>
        {WEEKDAYS.map((w) => (
          <div key={w} className="wd">
            {w}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={"x" + i} />;
          const p = markParts(m[d]);
          const out = d < from || d > to; // not employed that day
          return (
            <button
              key={d}
              type="button"
              disabled={out}
              className={"day" + (p ? " " + p.tone : "") + (sel === d ? " sel" : "")}
              onClick={() => {
                setSel(sel === d ? null : d);
                setNote("");
              }}
              aria-label={`${ordinal(d)}${out ? ", not employed" : p ? ", " + markWords(m[d]) : ""}`}
            >
              {d}
              {p && <span className="mk">{markShort(m[d])}</span>}
            </button>
          );
        })}
      </div>

      {sel ? (
        <div className="cal-pick">
          <div className="row between" style={{ marginBottom: 4 }}>
            <div className="bold">
              {DAY_NAMES[new Date(Date.UTC(y, mo - 1, sel)).getUTCDay()]} {ordinal(sel)}
            </div>
            <button type="button" className="link-btn" onClick={() => setSel(null)}>
              Close
            </button>
          </div>
          {parts && parts.off && (
            <div style={{ marginBottom: 4 }}>
              <Seg
                value={parts.paid ? "paid" : "unpaid"}
                onChange={(v) => choosePaid(sel, v === "paid")}
                options={[
                  { value: "paid", label: parts.half ? "Paid half day" : "Paid off" },
                  { value: "unpaid", label: parts.half ? "Unpaid half day" : "Unpaid off" },
                ]}
              />
            </div>
          )}
          {note && <div className="small part-month" style={{ margin: "6px 0 2px" }}>{note}</div>}
          {kinds.map((k) => (
            <button key={k.key} type="button" className={"cal-opt" + (kindOf(m[sel]) === k.key ? " on" : "")} onClick={() => choose(sel, k.key)}>
              <span className={"sw " + k.tone}>{k.short}</span>
              <span className="grow">
                {k.label}
                {k.hint && <small>{k.hint}</small>}
              </span>
            </button>
          ))}
          {m[sel] && (
            <button type="button" className="cal-opt" onClick={() => choose(sel, "")}>
              <span className="sw" />
              <span className="grow">{eventPaid ? "Clear this date" : "Worked at the kiosk"}</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {note && <div className="small part-month" style={{ margin: "12px 0 0" }}>{note}</div>}
          <div className="cal-legend">
            {MARKS.filter((x) => !eventPaid || x.key === "event").map((x) => (
              <span key={x.key}>
                <span className={"sw " + x.tone}>{x.short}</span> {x.key === "event" && !eventPaid ? "Event as well as the kiosk" : x.label}
              </span>
            ))}
            {!eventPaid && (
              <span>
                <span className="sw paid atevent">P+E</span> Off and at an event
              </span>
            )}
            {(from > 1 || to < days) && (
              <span>
                <span className="sw out" /> Not employed
              </span>
            )}
          </div>
        </>
      )}

      <div className={"small mt " + (problem ? "bad-text" : "muted")}>{problem || (summary.length ? summary.join(" · ") : "Tap a date to mark it.")}</div>
    </Sheet>
  );
}
