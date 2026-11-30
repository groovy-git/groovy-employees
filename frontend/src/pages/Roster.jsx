import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, CopyPlus, Download, MessageCircle, Minus, Plus, Printer, Share2, Store, UserPlus, Users } from "lucide-react";
import { useApp } from "../store";
import { api } from "../lib/api";
import { useCachedFetch } from "../lib/cached";
import { runBusy } from "../lib/busy";
import { navigate } from "../lib/router";
import { fmtDateTime, isAdmin, monthLabel, plural, shiftMonth, thisMonth, validMonth } from "../lib/format";
import {
  SHIFTS, copyFrom, coverage, dayAt, dayOff, editList, halves, kioskTable, kioskText, loadEdits, monthDates, otherUnsaved, overlap,
  overlapWords, parseDay, personTable, personText, putEdit, rebaseEdits, shiftHere, shiftHours, shiftOf, shortNames, splitDay, storeEdits, withShift,
} from "../lib/roster";
import { copyText, printHtml, tablePrintHtml, whatsappLink, whatsappText } from "../lib/print";
import { canSharePicture, copyPicture, kioskPicture, personPicture, rosterPicture, savePicture } from "../lib/rosterImage";
import TopBar, { Updating } from "../components/TopBar";
import { Chips, Empty, Field, Seg, Sheet, SkeletonList, useConfirm } from "../components/ui";

const KIOSK_KEY = "ge_roster_kiosk";
const lastKiosk = () => {
  try {
    return Number(localStorage.getItem(KIOSK_KEY)) || 0;
  } catch {
    return 0;
  }
};

// one screen per month, so nothing of one month can show on another
export default function Roster({ month: fromRoute }) {
  const month = validMonth(fromRoute) ? fromRoute : thisMonth();
  return <RosterMonth key={month} month={month} />;
}

function RosterMonth({ month }) {
  const { toast, user } = useApp();
  const admin = isAdmin(user);
  const { data, loading, reload, put } = useCachedFetch(`ge_roster_${month}`, () => api("getRoster", { month }).then((r) => r.data), [month], (e) => toast(e.message, "error"));
  const [edits, setEdits] = useState(() => loadEdits(month));
  const [kioskId, setKioskId] = useState(lastKiosk);
  const [cover, setCover] = useState({}); // kiosk id → people added to its grid who have no shift there yet
  const [cell, setCell] = useState(null); // { person, d } being changed
  const [personId, setPersonId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [share, setShare] = useState(null); // "kiosk" or a person's id
  const [busy, setBusy] = useState(false);
  const [confirm, confirmNode] = useConfirm();
  const todayRow = useRef(null);
  const dates = useMemo(() => monthDates(month), [month]);

  // fresh data: see which unsaved changes still stand
  useEffect(() => {
    if (data && !loading) setEdits((cur) => rebaseEdits(cur, data));
  }, [data, loading]);
  useEffect(() => storeEdits(month, edits), [month, edits]);

  const list = editList(edits);
  const dirty = list.length > 0;
  const clashes = list.filter((e) => e.clash).length;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // this month opens at today
  const loaded = !!data;
  useEffect(() => {
    if (loaded && todayRow.current && Number(data.today.slice(8)) > 8) todayRow.current.scrollIntoView({ block: "center" });
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (m) => navigate("roster/" + m, { replace: true });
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
        <TopBar title="Roster" />
        <div className="page">
          {nav}
          <div className="mt"><SkeletonList rows={6} height={48} /></div>
        </div>
      </>
    );

  if (!data.kiosks.length)
    return (
      <>
        <TopBar title="Roster" />
        <div className="page">
          {nav}
          <Empty
            icon={Store}
            title="No kiosks yet"
            text={admin ? "Add your kiosks and their timings first, then choose each person's kiosk on their profile." : "Ask an admin to add the kiosks first."}
            action={admin ? <button className="btn" onClick={() => navigate("kiosks")}><Store size={18} /> Add kiosks</button> : null}
          />
        </div>
      </>
    );

  const kiosk = data.kiosks.find((k) => k.id === kioskId) || data.kiosks[0];
  const chooseKiosk = (id) => {
    setKioskId(id);
    try {
      localStorage.setItem(KIOSK_KEY, String(id));
    } catch {
      /* private mode */
    }
  };

  // a date as it stands on the screen: the change not saved yet, or what is saved
  const editOf = (p, d) => edits[p.id] && edits[p.id][d];
  const valueOf = (p, d) => {
    const e = editOf(p, d);
    return e ? e.v : p.days[d] || "";
  };
  const savedOf = (p, d) => p.days[d] || "";
  const employed = (p, d) => d >= p.from && d <= p.to;

  // this kiosk's own people, then anyone else with a shift here this month or just added
  const worksHere = (p) => dates.some(({ d }) => dayAt(valueOf(p, d), kiosk.id).here);
  const added = cover[kiosk.id] || [];
  const own = data.people.filter((p) => p.kiosk_id === kiosk.id);
  const others = data.people.filter((p) => p.kiosk_id !== kiosk.id && (worksHere(p) || added.includes(p.id)));
  const people = [...own, ...others];
  const names = shortNames(people);
  const canCover = data.people.filter((p) => !people.includes(p));

  // days off so far, and the dates that go past the paid ones (as the slip counts them: the whole offs
  // use the paid ones first, then the half shifts)
  const offsOf = (p) => {
    const list = dates.filter(({ d }) => employed(p, d)).map(({ d }) => ({ d, off: dayOff(valueOf(p, d)) })).filter((x) => x.off);
    let left = p.offs === null ? Infinity : p.offs;
    const over = {};
    [...list.filter((x) => x.off === 1), ...list.filter((x) => x.off < 1)].forEach(({ d, off }) => {
      if (left >= off) left -= off;
      else over[d] = true;
    });
    return { used: list.reduce((n, x) => n + x.off, 0), over };
  };
  const offs = Object.fromEntries(people.map((p) => [p.id, offsOf(p)]));

  // who is missing, date by date
  const cover1 = (d) => coverage(data.people.filter((p) => employed(p, d)).map((p) => ({ v: valueOf(p, d), own: p.kiosk_id === kiosk.id })), kiosk.id);
  const gapOf = (d) => {
    const c = cover1(d);
    if (!c.started || (c.morning && c.evening)) return "";
    return !c.morning && !c.evening ? "Nobody" : !c.morning ? "No morning" : "No evening";
  };
  const gaps = dates.map(({ d }) => ({ d, gap: gapOf(d) }));
  const missing = gaps.filter((g) => g.gap).length;
  const empty = dates.filter(({ d }) => !cover1(d).started).length;
  // someone here with half a day at another kiosk whose times run into each other
  const clashing = dates.filter(({ d }) => people.some((p) => employed(p, d) && dayAt(valueOf(p, d), kiosk.id).here && overlap(valueOf(p, d), data.kiosks))).length;

  const setDay = (p, d, v) => setEdits((cur) => putEdit(cur, p, d, v));
  const setMany = (changes) => setEdits((cur) => changes.reduce((acc, c) => putEdit(acc, c.person, c.d, c.v), cur));

  const save = async () => {
    setBusy(true);
    try {
      const r = await runBusy("Saving the roster…", () => api("saveRoster", { month, changes: list.map(({ employee_id, day, v, was }) => ({ employee_id, day, v, was })) }));
      setEdits({});
      put(r.data);
      toast(r.message, "success");
    } catch (ex) {
      if (ex.code === "CONFLICT") {
        toast(ex.message + " Your changes are still here: check the dates marked in red, then save again.", "warn", 7000);
        reload();
      } else toast(ex.message, "error", 5000);
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (await confirm({ title: "Discard your changes?", text: `${plural("date", list.length)} in ${monthLabel(month)} will go back to what is saved.`, okText: "Discard", danger: true })) setEdits({});
  };

  const copyLast = async () => {
    const prev = shiftMonth(month, -1);
    try {
      const before = (await runBusy("Reading last month…", () => api("getRoster", { month: prev }))).data;
      const open = new Set(data.kiosks.filter((k) => k.active).map((k) => k.id));
      const changes = [];
      own.forEach((p) => {
        const old = before.people.find((x) => x.id === p.id);
        if (!old) return;
        dates.forEach(({ d }) => {
          if (!employed(p, d) || valueOf(p, d)) return; // only dates not filled in
          const v = old.days[copyFrom(month, d)];
          const day = parseDay(v);
          if (!day || day.off || !day.parts.every((x) => open.has(x.kiosk))) return;
          changes.push({ person: p, d, v });
        });
      });
      if (!changes.length) return toast(`Nothing to copy from ${monthLabel(prev)}.`, "warn", 3500);
      setMany(changes);
      toast(`${plural("shift", changes.length)} copied. Offs are not copied; check and save.`, "success", 4500);
    } catch (ex) {
      toast(ex.message, "error");
    }
  };

  const saveOffs = async (p, value) => {
    try {
      const r = await runBusy("Saving offs…", () => api("setRosterOffs", { month, employee_id: p.id, offs: value }));
      put(r.data);
      toast(r.message, "success");
    } catch (ex) {
      toast(ex.message, "error", 4000);
    }
  };

  const openShare = (what) => (dirty ? toast("Save the roster first, so what you share is what is saved.", "warn", 3500) : setShare(what));

  const person = personId && data.people.find((p) => p.id === personId);
  const unsaved = otherUnsaved(month);

  return (
    <>
      <TopBar
        title="Roster"
        sub={kiosk.name}
        right={
          <>
            {loading && <Updating />}
            {people.length > 0 && (
              <button className="icon-btn" onClick={() => openShare("kiosk")} aria-label="Share this month">
                <Share2 size={20} />
              </button>
            )}
          </>
        }
      />
      <div className={"page" + (dirty ? " has-bar" : "")}>
        {nav}
        {data.kiosks.length > 1 && (
          <div className="mt">
            <Chips value={kiosk.id} onChange={chooseKiosk} options={data.kiosks.map((k) => ({ value: k.id, label: k.name + (k.active ? "" : " (closed)") }))} />
          </div>
        )}
        {unsaved.map((m) => (
          <div key={m} className="part-month small mt" style={{ marginBottom: 0 }}>
            {monthLabel(m)} has changes not saved yet.{" "}
            <button className="link-btn" onClick={() => go(m)}>Open</button>
          </div>
        ))}

        {people.length === 0 ? (
          <Empty
            icon={Users}
            title="Nobody at this kiosk"
            text={admin ? `Choose ${kiosk.name} on the profile of each person who works here, or add someone from another kiosk.` : "Ask an admin to choose this kiosk on each person's profile, or add someone from another kiosk."}
            action={canCover.length ? <button className="btn" onClick={() => setAdding(true)}><UserPlus size={18} /> Add cover</button> : null}
          />
        ) : (
          <>
            <div className="row wrap mt" style={{ gap: 8 }}>
              <button className="btn secondary small" onClick={copyLast} disabled={loading}>
                <CopyPlus size={16} /> Copy last month
              </button>
              {canCover.length > 0 && (
                <button className="btn secondary small" onClick={() => setAdding(true)}>
                  <UserPlus size={16} /> Add cover
                </button>
              )}
            </div>
            <div className="small mt">
              {missing > 0 && (
                <div className="bad-text bold">
                  <AlertTriangle size={14} style={{ verticalAlign: "-2px" }} /> {plural("date", missing)} without enough people
                </div>
              )}
              {clashing > 0 && (
                <div className="bad-text bold">
                  <AlertTriangle size={14} style={{ verticalAlign: "-2px" }} /> {plural("date", clashing)} with overlapping times at two kiosks
                </div>
              )}
              <div className="muted">
                {empty === dates.length ? "Nothing filled in yet. Tap a name to fill many dates at once, or a box for one date." : empty ? `${plural("date", empty)} not filled in` : missing ? "Every date is filled in" : "Every date is covered"}
              </div>
            </div>

            <div className={"roster-wrap" + (people.length > 4 ? " wide" : "")}>
              <table className="roster" aria-label={`${kiosk.name}, ${monthLabel(month)}`}>
                <thead>
                  <tr>
                    <th className="rd" />
                    {people.map((p, i) => (
                      <th key={p.id} className="rp">
                        <button onClick={() => setPersonId(p.id)} aria-label={`${p.name}: fill dates, share`}>
                          <span className="ellipsis">{names[i]}</span>
                          <small className={p.offs !== null && offs[p.id].used > p.offs ? "bad-text" : ""}>{p.offs === null ? "Event" : `Off ${halves(offs[p.id].used)} of ${halves(p.offs)}`}</small>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {dates.map(({ d, wd, dow }, i) => {
                    const today = data.today === `${month}-${String(d).padStart(2, "0")}`;
                    return (
                      <tr key={d} ref={today ? todayRow : null} className={(today ? "today" : "") + (dow === 0 ? " sun" : "")}>
                        <th className="rd" scope="row">
                          <span>
                            {wd} <b>{d}</b>
                          </span>
                          {gaps[i].gap && <small>{gaps[i].gap}</small>}
                        </th>
                        {people.map((p) => (
                          <td key={p.id}>
                            <Cell
                              p={p}
                              d={d}
                              v={valueOf(p, d)}
                              edit={editOf(p, d)}
                              over={offs[p.id].over[d]}
                              employed={employed(p, d)}
                              kiosk={kiosk}
                              kiosks={data.kiosks}
                              onTap={() => setCell({ person: p, d })}
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="roster-legend small">
              {SHIFTS.map((s) => (
                <span key={s.key}>
                  <span className={"sw rc-" + s.key} /> {s.label} {shiftHours(kiosk, s.key)}
                </span>
              ))}
              <span>
                <span className="sw rc-O" /> Off
              </span>
            </div>
            <div className="tiny muted center mt">
              A half shift counts as half a day off.
              {data.updated_at ? ` Last saved by ${data.updated_by}, ${fmtDateTime(data.updated_at)}.` : ""}
            </div>
          </>
        )}
      </div>

      {dirty && (
        <div className="actionbar">
          <button className="btn secondary" disabled={busy} onClick={discard}>
            Discard
          </button>
          <button className="btn" disabled={busy || loading} onClick={save}>
            {clashes ? `Save (${clashes} to check)` : `Save ${plural("change", list.length)}`}
          </button>
        </div>
      )}

      {cell && (
        <CellSheet
          {...cell}
          month={month}
          wd={dates[cell.d - 1].wd}
          v={valueOf(cell.person, cell.d)}
          edit={editOf(cell.person, cell.d)}
          saved={savedOf(cell.person, cell.d)}
          kiosk={kiosk}
          kiosks={data.kiosks}
          used={offsOf(cell.person).used}
          onClose={() => setCell(null)}
          onPick={(v) => {
            setDay(cell.person, cell.d, v);
            setCell(null);
          }}
        />
      )}
      {person && (
        <PersonSheet
          p={person}
          admin={admin}
          month={month}
          dates={dates}
          kiosk={kiosk}
          kiosks={data.kiosks}
          used={offsOf(person).used}
          valueOf={valueOf}
          employed={employed}
          onClose={() => setPersonId(null)}
          onFill={(changes) => {
            setMany(changes);
            setPersonId(null);
          }}
          onOffs={(value) => saveOffs(person, value)}
          onShare={() => {
            setPersonId(null);
            openShare(person.id);
          }}
        />
      )}
      {adding && (
        <Sheet open onClose={() => setAdding(false)} title={`Add cover at ${kiosk.name}`}>
          <p className="small muted" style={{ marginTop: 0 }}>They get a column here, so you can give them a shift. They stay on their own kiosk's roster too.</p>
          <div className="list">
            {canCover.map((p) => {
              const home = data.kiosks.find((k) => k.id === p.kiosk_id);
              return (
                <button
                  key={p.id}
                  className="list-item"
                  onClick={() => {
                    setCover({ ...cover, [kiosk.id]: [...added, p.id] });
                    setAdding(false);
                  }}
                >
                  <div className="grow">
                    <div className="title">{p.name}</div>
                    <div className="sub">
                      Emp No. {p.emp_no}
                      {home ? ` · ${home.name}` : ""}
                    </div>
                  </div>
                  <Plus size={18} color="var(--brown)" />
                </button>
              );
            })}
          </div>
        </Sheet>
      )}
      {share && <ShareSheet what={share} data={data} month={month} kiosk={kiosk} people={people} onClose={() => setShare(null)} />}
      {confirmNode}
    </>
  );
}

/* ---------- one box of the grid ---------- */

function Cell({ p, d, v, edit, over, employed, kiosk, kiosks, onTap }) {
  if (!employed) return <div className="rc rc-out" title="Not employed" />;
  const at = dayAt(v, kiosk.id);
  const away = at.away[0];
  const awayName = away ? (kiosks.find((k) => k.id === away.kiosk) || { name: "another kiosk" }).name : "";
  const main = at.blank ? "" : at.off ? "Off" : at.here ? shiftOf(at.here).label : shiftOf(away.shift).label + (at.away[1] ? " +" : "");
  const tone = at.blank ? "blank" : at.off ? "O" : at.here || "away";
  const both = overlap(v, kiosks);
  return (
    <button
      type="button"
      className={`rc rc-${tone}` + (over ? " over" : "") + (edit ? " edited" : "") + (edit && edit.clash ? " clash" : "")}
      onClick={onTap}
      aria-label={`${p.name}, ${d}: ${main || "not filled in"}${away ? " at " + awayName : ""}${both ? ", " + overlapWords(both) : ""}${over ? ", more than the paid offs" : ""}${edit ? ", not saved" : ""}`}
    >
      {main || <Plus size={14} />}
      {away && (
        <small className={"ellipsis" + (both ? " bad-text" : "")}>
          {both ? "⚠ " : ""}
          {at.here ? shiftOf(away.shift).short + " " : ""}
          {awayName}
        </small>
      )}
      {over && <small>unpaid</small>}
    </button>
  );
}

// what a date says, in words, for the sheets
function words(v, kiosks) {
  const d = parseDay(v);
  if (!d) return "not filled in";
  if (d.off) return "Off";
  return d.parts.map((x) => `${shiftOf(x.shift).label} at ${(kiosks.find((k) => k.id === x.kiosk) || { name: "another kiosk" }).name}`).join(" and ");
}

function CellSheet({ person, d, month, wd, v, edit, saved, kiosk, kiosks, used, onClose, onPick }) {
  const at = dayAt(v, kiosk.id);
  const closed = !kiosk.active;
  // what one more day off would come to, for the note under Off
  const withOff = used - dayOff(v) + 1;
  const nameOf = (id) => (kiosks.find((k) => k.id === id) || { name: "another kiosk" }).name;
  const other = { M: "evening", E: "morning" };
  // `next` is what the date becomes; a shift at a closed kiosk is only offered if it is there already
  const option = (key, label, note, next, tone) => {
    const both = overlap(next, kiosks);
    return (
      <button key={key} type="button" className={"cal-opt" + (next === v ? " on" : "")} disabled={closed && !["", "O", saved].includes(next)} onClick={() => onPick(next)}>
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
  const add = (key, label, note, next, tone) => rows.push({ key, label, note, next, tone });
  SHIFTS.forEach((s) => {
    const h = shiftHere(v, s.key, kiosk.id, kiosks);
    const from = h.instead.length ? ` · instead of ${h.instead.map(nameOf).join(" and ")}` : "";
    const pay = s.key === "F" ? "" : h.kept ? ` · with the ${other[s.key]} at ${nameOf(h.kept)}: full day` : " · half a day off";
    add(s.key, s.label, shiftHours(kiosk, s.key) + pay + from, h.v, s.key);
    // keeping the other half is the usual wish; dropping it has to be asked for by name
    if (h.kept) add(s.key + "-only", `${s.label} only`, `Half a day off · nothing at ${[h.kept, ...h.instead].map(nameOf).join(" or ")}`, s.key + kiosk.id, s.key);
  });
  const shown = rows.map((r) => r.next);
  const splits = kiosks
    .filter((k) => k.id !== kiosk.id && k.active)
    .flatMap((k) => ["M", "E"].map((s) => ({ key: s + k.id, shift: s, k, next: splitDay(s, kiosk.id, k.id) })))
    .filter((x) => !shown.includes(x.next));
  return (
    <Sheet open onClose={onClose} title={`${person.name} · ${wd} ${d} ${monthLabel(month, true).split(" ")[0]}`}>
      {edit && edit.clash && (
        <div className="part-month small">
          Someone else changed this date to <b>{words(saved, kiosks)}</b>. Yours: <b>{words(v, kiosks)}</b>. Save keeps yours.{" "}
          <button className="link-btn" onClick={() => onPick(saved)}>Keep theirs</button>
        </div>
      )}
      {at.away.length > 0 && (
        <div className="part-month small">
          Now: <b>{words(v, kiosks)}</b>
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
          <div className="section-label" style={{ marginBottom: 2 }}>Not working</div>
        </>
      )}
      {option("O", "Off", person.offs === null ? "Not paid: they are paid for the days they work" : withOff > person.offs ? `Makes ${halves(withOff)} of ${halves(person.offs)} paid offs: ${halves(withOff - person.offs)} unpaid` : `Makes ${halves(withOff)} of ${halves(person.offs)} paid offs`, "O", "O")}
      {v && option("clear", "Clear this date", "", "", "blank")}
    </Sheet>
  );
}

/* ---------- one person: fill many dates, their offs, their own roster ---------- */

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const WEEK_NAMES = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function PersonSheet({ p, admin, month, dates, kiosk, kiosks, used, valueOf, employed, onClose, onFill, onOffs, onShare }) {
  const [shift, setShift] = useState("F");
  const [from, setFrom] = useState(p.from);
  const [to, setTo] = useState(p.to);
  const [week, setWeek] = useState(WEEK);
  const [blankOnly, setBlankOnly] = useState(true);
  const [there, setThere] = useState(0); // the kiosk for the other half of the day, if any
  const elsewhere = kiosks.filter((k) => k.id !== kiosk.id && k.active);
  const half = shift === "M" || shift === "E";
  const toggle = (w) => setWeek(week.includes(w) ? week.filter((x) => x !== w) : [...week, w]);

  const changes = dates
    .filter(({ d, dow }) => employed(p, d) && d >= from && d <= to && week.includes(dow))
    .filter(({ d }) => !blankOnly || !valueOf(p, d))
    .map(({ d }) => ({ person: p, d, v: shift === "O" ? "O" : shift === "X" ? "" : half && there ? splitDay(shift, kiosk.id, there) : withShift(valueOf(p, d), shift, kiosk.id, kiosks) }))
    .filter((c) => c.v !== valueOf(p, c.d));
  // what that comes to, so a half day off or an overlap is never a surprise
  const halfDays = changes.filter((c) => dayOff(c.v) === 0.5).length;
  const runIn = changes.map((c) => overlap(c.v, kiosks)).find(Boolean);
  const keeping = half && !there ? changes.filter((c) => dayOff(c.v) === 0).length : 0;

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
      {p.offs !== null && (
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
      )}

      <div className="field">
        <label>Fill with</label>
        <Seg
          wrap
          value={shift}
          onChange={setShift}
          options={[...(kiosk.active ? SHIFTS.map((s) => ({ value: s.key, label: s.label })) : []), { value: "O", label: "Off" }, { value: "X", label: "Clear" }]}
        />
        <div className="hint">{shift === "O" ? "A day off" : shift === "X" ? "Empties the dates" : `${kiosk.name}, ${shiftHours(kiosk, shift)}`}</div>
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
          {runIn && <span className="bad-text bold">⚠ {overlapWords(runIn)}</span>}
        </div>
      )}
    </Sheet>
  );
}

/* ---------- sharing what is saved ---------- */

function ShareSheet({ what, data, month, kiosk, people, onClose }) {
  const { toast, settings } = useApp();
  const [pic, setPic] = useState(null);
  const [failed, setFailed] = useState(false);
  const [asText, setAsText] = useState(false);
  const person = what === "kiosk" ? null : data.people.find((p) => p.id === what);
  const valueOf = (p, d) => p.days[d] || "";
  const args = person ? { person, kiosks: data.kiosks, month, valueOf } : { kiosk, kiosks: data.kiosks, month, people, valueOf };
  const text = person ? personText(args) : kioskText(args);
  const title = `${person ? person.name : kiosk.name} · ${monthLabel(month)}`;
  // the kiosk's table needs a fixed-width face on WhatsApp; one person's list is plain lines
  const message = person ? text : whatsappText(text);

  // the picture is made as soon as this opens: a phone only lets a share start right inside the tap
  useEffect(() => {
    let live = true;
    let made = null;
    rosterPicture(
      person ? personPicture(args) : kioskPicture(args),
      { left: settings.business_name || "", right: data.updated_at ? `Last saved ${fmtDateTime(data.updated_at)}` : "" },
      `${person ? person.name : kiosk.name}-${month}`,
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
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
    <Sheet open full onClose={onClose} title={title}>
      <button className="btn wa block" disabled={!pic} onClick={send}>
        <MessageCircle size={18} /> WhatsApp
      </button>
      <div className="grid-2" style={{ marginTop: 10 }}>
        <button className="btn secondary" onClick={() => printHtml(tablePrintHtml(person ? personTable(args) : kioskTable(args)))}>
          <Printer size={18} /> Print
        </button>
        <button className="btn secondary" disabled={!pic} onClick={() => save("Picture saved")}>
          <Download size={18} /> Save picture
        </button>
      </div>
      <div className="tiny muted" style={{ margin: "8px 0 10px" }}>
        {failed
          ? "The picture couldn't be made on this device, so here is the roster as text."
          : direct || !pic
            ? "Sends this picture. Choose WhatsApp in the menu that opens, then the chat or group."
            : phone
              ? "Saves this picture, for you to attach in WhatsApp."
              : "Copies this picture, for you to paste into the chat in WhatsApp."}
      </div>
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
