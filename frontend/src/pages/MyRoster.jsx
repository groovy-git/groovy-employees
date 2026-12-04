import { useEffect, useState } from "react";
import { CalendarX, ChevronLeft, ChevronRight, Users } from "lucide-react";
import { useApp } from "../store";
import { cachedData, useCachedFetch } from "../lib/cached";
import { READ, loadRosterAround } from "../lib/load";
import { navigate } from "../lib/router";
import { ordinal } from "../lib/slip";
import { fmtDateTime, istDate, monthLabel, plural, shiftMonth, thisMonth, validMonth } from "../lib/format";
import { dateIn, eventCodes, eventDays, eventOnly, eventWhere, firstName, halves, isEvent, kioskCodes, monthDates, offsUsed, parseDay, shiftHours, shiftOf } from "../lib/roster";
import TopBar, { OldFigures, Updating } from "../components/TopBar";
import { DayBox } from "../components/RosterPerson";
import { Empty, Sheet, SkeletonList } from "../components/ui";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A salesperson's own month: today and tomorrow first, then the month as a calendar, their paid offs, the
 * events they are at, and on each date who works with them. Read-only: the roster is made by the managers.
 */
export default function MyRoster({ month: fromRoute }) {
  const month = validMonth(fromRoute) ? fromRoute : thisMonth();
  return <MyMonth key={month} month={month} />;
}

// what was on their roster when they last looked, kept on this phone for each login and month
const seenKey = (userId, month) => `ge_seen_${userId}_${month}`;
const recallSeen = (key) => {
  try {
    const s = localStorage.getItem(key);
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};
const keepSeen = (key, days) => {
  try {
    localStorage.setItem(key, JSON.stringify(days || {}));
  } catch {
    /* private mode */
  }
};

/** A date in lines: [{ title, sub, tone }] — a shift with its hours, the event with its place and time. */
export function dayLines(v, data, only) {
  const day = parseDay(v);
  if (!day) return [{ title: only ? "Not working" : "Not filled in yet", tone: "blank" }];
  if (day.off) return [{ title: "Off", tone: "O" }];
  const lines = day.parts.map((x) => {
    const k = data.kiosks.find((y) => y.id === x.kiosk);
    return { title: `${shiftOf(x.shift).label} at ${k ? k.name : "another kiosk"}`, sub: k ? shiftHours(k, x.shift) : "", tone: x.shift };
  });
  if (day.event) {
    const ev = data.events.find((x) => x.id === day.eventId);
    lines.push({ title: ev ? ev.name : "An event", sub: ev ? eventWhere(ev) : "Ask your manager where", tone: "V", note: ev ? ev.notes : "" });
  }
  return lines;
}

function MyMonth({ month }) {
  const { toast, user } = useApp();
  const read = READ.myRoster(month);
  const q = useCachedFetch(read.key, read.action, read.payload, (e) => toast(e.message, "error"));
  const { data, loading, fresh } = q;
  const [open, setOpen] = useState(null); // the date whose sheet is open
  const key = seenKey(user.id, month);
  const [seen, setSeen] = useState(() => recallSeen(key));

  useEffect(() => {
    if (fresh && !loading) loadRosterAround(month, READ.myRoster); // the months either side, for the arrows
  }, [fresh, loading, month]);
  // the first look at a month: nothing to mark, only to remember
  useEffect(() => {
    if (fresh && !loading && data && data.me && !seen) {
      keepSeen(key, data.me.days);
      setSeen(data.me.days);
    }
  }, [fresh, loading, data, seen, key]);

  const go = (m) => navigate("mine/" + m, { replace: true });
  const nav = (
    <div className="month-nav">
      <button className="icon-btn soft" onClick={() => go(shiftMonth(month, -1))} aria-label="Earlier month">
        <ChevronLeft />
      </button>
      <h2>{monthLabel(month)}</h2>
      <button className="icon-btn soft" onClick={() => go(shiftMonth(month, 1))} aria-label="Later month">
        <ChevronRight />
      </button>
    </div>
  );

  if (!data)
    return (
      <>
        <TopBar title="My roster" />
        <div className="page">
          {nav}
          <div className="mt">
            <SkeletonList rows={5} height={56} />
          </div>
        </div>
      </>
    );

  const me = data.me;
  if (!me)
    return (
      <>
        <TopBar title="My roster" right={loading ? <Updating /> : null} />
        <div className="page">
          <OldFigures q={q} />
          {nav}
          <Empty icon={CalendarX} title={`Nothing in ${monthLabel(month)}`} text="You weren't working here that month." />
        </div>
      </>
    );

  const dates = monthDates(month);
  const only = eventOnly(me);
  const employed = (d) => d >= me.from && d <= me.to;
  const valueOf = (p, d) => p.days[d] || "";
  const offs = offsUsed(dates.filter(({ d }) => employed(d)).map(({ d }) => ({ d, v: valueOf(me, d) })), me.offs);
  const codes = kioskCodes(data.kiosks);
  const evCodes = eventCodes(data.events);
  const home = data.kiosks.find((k) => k.id === me.kiosk_id);
  const lead = (dates[0].dow + 6) % 7; // weeks start on Monday
  const eventCount = dates.filter(({ d }) => isEvent(valueOf(me, d))).length;

  // dates changed since they last looked (only once the figures are fresh: old ones would mislead)
  const changed = fresh && seen ? dates.filter(({ d }) => employed(d) && (seen[d] || "") !== (me.days[d] || "")).map(({ d }) => d) : [];
  const markSeen = () => {
    keepSeen(key, me.days);
    setSeen(me.days);
  };

  // today and tomorrow, when this month has them; tomorrow may be next month's first day. From the phone's
  // clock, not the answer's: an answer kept from yesterday would show yesterday as today
  const todayStr = istDate();
  const inThis = todayStr.slice(0, 7) === month;
  const tStr = istDate(1);
  const nextData = tStr.slice(0, 7) === month ? data : cachedData("my_roster_" + tStr.slice(0, 7));
  const soon = inThis
    ? [
        { label: "Today", d: Number(todayStr.slice(8, 10)), data, dateStr: todayStr },
        ...(nextData && nextData.me ? [{ label: "Tomorrow", d: Number(tStr.slice(8, 10)), data: nextData, dateStr: tStr }] : []),
      ]
    : [];
  const wdOf = (s) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(s + "T00:00:00Z").getUTCDay()];

  return (
    <>
      <TopBar title="My roster" sub={me.name} right={loading ? <Updating /> : null} />
      <div className="page">
        <OldFigures q={q} />
        {nav}

        {soon.length > 0 && (
          <div className="card mt">
            {soon.map((x, i) => {
              const v = x.data.me.days[x.d] || "";
              const out = x.d < x.data.me.from || x.d > x.data.me.to;
              return (
                <div key={x.label} style={i ? { marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--line)" } : null}>
                  <div className="small muted bold">
                    {x.label} · {wdOf(x.dateStr)} {x.d} {MON[Number(x.dateStr.slice(5, 7)) - 1]}
                  </div>
                  {out ? (
                    <div className="muted">Not working here</div>
                  ) : (
                    dayLines(v, x.data, only).map((l, j) => (
                      <div key={j} className="row" style={{ gap: 8, marginTop: 4, alignItems: "flex-start" }}>
                        <span className={"sw rc-" + l.tone} style={{ flex: "none", marginTop: 2 }} />
                        <div>
                          <div className="bold">{l.title}</div>
                          {l.sub && <div className="small muted">{l.sub}</div>}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="mt">
          <div className="row between" style={{ gap: 8, minHeight: 28 }}>
            <span className="bold">
              {only ? "Paid per event day" : `Off ${halves(offs.used)} of ${halves(me.offs)}`}{" "}
              <span className={"small " + (!only && offs.used > me.offs ? "bad-text" : "muted")}>
                {only
                  ? "· " + (eventCount ? plural("event day", eventCount) : "no event days yet")
                  : offs.used > me.offs
                    ? `· ${halves(offs.used - me.offs)} unpaid`
                    : offs.used < me.offs
                      ? `· ${halves(me.offs - offs.used)} left`
                      : "· all used"}
              </span>
            </span>
          </div>
          {changed.length > 0 && (
            <div className="part-month small" style={{ margin: "6px 0 0" }}>
              <span className="dot-new" />{" "}
              {changed.length === 1
                ? `The ${ordinal(changed[0])} has changed since you last looked.`
                : changed.length <= 5
                  ? `${changed.length} dates have changed since you last looked: ${changed.join(", ")}.`
                  : `${changed.length} dates are new or changed since you last looked.`}{" "}
              <button className="link-btn" onClick={markSeen}>
                OK
              </button>
            </div>
          )}
        </div>

        <div className="pcal mt" role="grid" aria-label={`${me.name}, ${monthLabel(month)}`}>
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
              p={me}
              d={d}
              sunday={dow === 0}
              today={todayStr === dateIn(month, d)}
              v={valueOf(me, d)}
              over={offs.over[d]}
              changed={changed.includes(d)}
              readOnly
              employed={employed(d)}
              kiosks={data.kiosks}
              codes={codes}
              evCodes={evCodes}
              events={data.events}
              onTap={() => setOpen(d)}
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
          {data.events.map((x) => (
            <span key={"e" + x.id}>
              <b>{evCodes[x.id]}</b> {x.name}
            </span>
          ))}
          {data.kiosks
            .filter((k) => k.id !== me.kiosk_id)
            .map((k) => (
              <span key={k.id}>
                <b>{codes[k.id]}</b> {k.name}
              </span>
            ))}
        </div>

        {data.events.length > 0 && (
          <>
            <div className="section-label mt">Your events</div>
            <div className="list">
              {data.events.map((x) => (
                <div key={x.id} className="list-item" style={{ cursor: "default" }}>
                  <div className="grow">
                    <div className="title">{x.name}</div>
                    <div className="sub">{[x.place, eventDays(x), x.time].filter(Boolean).join(" · ")}</div>
                    {x.notes && <div className="small" style={{ marginTop: 2 }}>{x.notes}</div>}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="tiny muted center mt">
          Tap a date to see who works with you. {only ? "" : "A half shift counts as half a day off. "}Your roster is made by your manager: ask them for a change.
          {data.updated_at ? ` Last changed ${fmtDateTime(data.updated_at)}.` : ""}
        </div>
      </div>

      {open && (
        <DaySheet
          d={open}
          wd={dates[open - 1].wd}
          month={month}
          v={valueOf(me, open)}
          employed={employed(open)}
          only={only}
          data={data}
          changed={changed.includes(open)}
          was={seen ? seen[open] || "" : ""}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

/** One date: what it is, the event's note, and who else is at the same kiosk or event. */
function DaySheet({ d, wd, month, v, employed, only, data, changed, was, onClose }) {
  const lines = employed ? dayLines(v, data, only) : [{ title: "Not working here", tone: "blank" }];
  const others = data.with[d] || [];
  const places = [];
  others.forEach((o) => {
    const k = o.event ? "e" + o.event : "k" + o.kiosk;
    let g = places.find((x) => x.k === k);
    if (!g) {
      const x = o.event ? data.events.find((y) => y.id === o.event) : data.kiosks.find((y) => y.id === o.kiosk);
      g = { k, name: x ? x.name : o.event ? "the event" : "the kiosk", list: [] };
      places.push(g);
    }
    g.list.push(o.shift ? `${firstName(o.name)} (${shiftOf(o.shift).label})` : firstName(o.name));
  });
  const working = parseDay(v) && !parseDay(v).off;
  return (
    <Sheet open onClose={onClose} title={`${wd} ${d} ${monthLabel(month, true).split(" ")[0]}`}>
      {changed && (
        <div className="part-month small">
          <span className="dot-new" /> Changed since you last looked{was ? ". It was: " + dayLines(was, data, only).map((l) => l.title).join(" and ") : ""}.
        </div>
      )}
      {lines.map((l, i) => (
        <div key={i} className="row" style={{ gap: 10, marginBottom: 10, alignItems: "flex-start" }}>
          <span className={"sw rc-" + l.tone} style={{ flex: "none", marginTop: 2 }} />
          <div>
            <div className="bold">{l.title}</div>
            {l.sub && <div className="small muted">{l.sub}</div>}
            {l.note && <div className="small" style={{ marginTop: 2 }}>{l.note}</div>}
          </div>
        </div>
      ))}
      {working && (
        <>
          <div className="section-label" style={{ marginBottom: 4 }}>
            <Users size={13} style={{ verticalAlign: "-2px" }} /> Working with you
          </div>
          {places.length ? (
            places.map((g) => (
              <div key={g.k} className="small" style={{ marginBottom: 6 }}>
                <b>{g.name}:</b> {g.list.join(", ")}
              </div>
            ))
          ) : (
            <div className="small muted">Nobody else is on the roster there that day.</div>
          )}
        </>
      )}
    </Sheet>
  );
}
