import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, CopyPlus, Plus, Share2, Store, UserPlus, Users } from "lucide-react";
import { useApp } from "../store";
import { api } from "../lib/api";
import { useCachedFetch } from "../lib/cached";
import { READ, loadRosterAround } from "../lib/load";
import { runBusy } from "../lib/busy";
import { navigate } from "../lib/router";
import { fmtDateTime, isAdmin, monthLabel, plural, shiftMonth, thisMonth, validMonth } from "../lib/format";
import {
  SHIFTS, copyFrom, coverage, dayAt, dayOff, editList, halves, loadEdits, monthDates, otherUnsaved, othersAt, overlap, overlapWords, parseDay,
  putEdit, rebaseEdits, shiftHours, shiftOf, shortNames, storeEdits,
} from "../lib/roster";
import TopBar, { OldFigures, Updating } from "../components/TopBar";
import RosterPerson from "../components/RosterPerson";
import { CellSheet, PersonSheet, ShareSheet } from "../components/RosterSheets";
import { Chips, Empty, Seg, Sheet, SkeletonList, useConfirm } from "../components/ui";

// what was last looked at on this device: the kiosk, the person, and which of the two ways
const KIOSK_KEY = "ge_roster_kiosk";
const WHO_KEY = "ge_roster_person";
const VIEW_KEY = "ge_roster_view";
const recall = (key) => {
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
};
const remember = (key, value) => {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* private mode */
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
  const read = READ.roster(month);
  const q = useCachedFetch(read.key, read.action, read.payload, (e) => toast(e.message, "error"));
  const { data, loading, fresh, reload, replace } = q;
  useEffect(() => {
    if (fresh && !loading) loadRosterAround(month); // the months either side, for the arrows
  }, [fresh, loading, month]);
  const [edits, setEdits] = useState(() => loadEdits(month));
  const [view, setView] = useState(() => (recall(VIEW_KEY) === "person" ? "person" : "kiosk"));
  const [kioskId, setKioskId] = useState(() => Number(recall(KIOSK_KEY)) || 0);
  const [whoId, setWhoId] = useState(() => Number(recall(WHO_KEY)) || 0);
  const [cover, setCover] = useState({}); // kiosk id → people added to its grid who have no shift there yet
  const [cell, setCell] = useState(null); // { person, d, kioskId } being changed
  const [personId, setPersonId] = useState(null); // whose many dates are being filled
  const [fillAt, setFillAt] = useState(0); // …and at which kiosk, from a person's own month
  const [mobiles, setMobiles] = useState(null); // an admin's, fetched when first needed
  const [adding, setAdding] = useState(false);
  const [share, setShare] = useState(null); // "kiosk" or a person's id
  const [busy, setBusy] = useState(false);
  const [confirm, confirmNode] = useConfirm();
  const todayRow = useRef(null);
  const dates = useMemo(() => monthDates(month), [month]);

  // fresh data: see which unsaved changes still stand
  useEffect(() => {
    if (data && fresh && !loading) setEdits((cur) => rebaseEdits(cur, data));
  }, [data, fresh, loading]);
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
    remember(KIOSK_KEY, id);
  };
  const byPerson = view === "person";
  const who = data.people.find((p) => p.id === whoId) || data.people[0] || null;
  const chooseView = (v) => {
    setView(v);
    remember(VIEW_KEY, v);
  };
  const chooseWho = (id) => {
    setWhoId(id);
    remember(WHO_KEY, id);
  };
  // from the kiosk's grid to one person's month
  const openMonth = (id) => {
    setPersonId(null);
    chooseWho(id);
    chooseView("person");
    window.scrollTo(0, 0);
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

  // the kiosk a person's date starts at: where they are that day, else their own, else the first open one
  const kioskFor = (p, d) => {
    const open = data.kiosks.filter((k) => k.active);
    const there = d ? (parseDay(valueOf(p, d))?.parts || []).map((x) => x.kiosk) : [];
    const own = data.kiosks.find((k) => k.id === p.kiosk_id);
    return there.includes(p.kiosk_id) ? p.kiosk_id : there[0] || (own && own.active ? own.id : (open[0] || data.kiosks[0]).id);
  };
  const setDay = (p, d, v) => setEdits((cur) => putEdit(cur, p, d, v));
  const setMany = (changes) => setEdits((cur) => changes.reduce((acc, c) => putEdit(acc, c.person, c.d, c.v), cur));

  const save = async () => {
    setBusy(true);
    try {
      const r = await runBusy("Saving the roster…", () => api("saveRoster", { month, changes: list.map(({ employee_id, day, v, was }) => ({ employee_id, day, v, was })) }));
      setEdits({});
      replace(r.data);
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

  const copyLast = async (list) => {
    const prev = shiftMonth(month, -1);
    try {
      const before = (await runBusy("Reading last month…", () => api("getRoster", { month: prev }))).data;
      const open = new Set(data.kiosks.filter((k) => k.active).map((k) => k.id));
      const changes = [];
      list.forEach((p) => {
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
    if (!fresh) return toast("Still updating. Try again in a moment.", "warn"); // one more than an old number would be wrong
    try {
      const r = await runBusy("Saving offs…", () => api("setRosterOffs", { month, employee_id: p.id, offs: value }));
      replace(r.data);
      toast(r.message, "success");
    } catch (ex) {
      toast(ex.message, "error", 4000);
    }
  };

  // an admin can message someone straight from their roster. The numbers come fresh from the admins' own
  // list — never an older one, which could send it to the wrong person. The roster itself has none, so a
  // manager's app never receives one.
  const loadMobiles = () => {
    if (!admin || mobiles) return;
    api("listEmployees")
      .then((r) => setMobiles(Object.fromEntries(r.data.map((e) => [e.id, e.phone]))))
      .catch(() => setMobiles({}));
  };
  const openShare = (what) => {
    if (dirty) return toast("Save the roster first, so what you share is what is saved.", "warn", 3500);
    if (!fresh) return toast(loading ? "Still updating. Try again in a moment." : "Couldn't update, so this may be old. Try again first.", "warn", 3500);
    if (what !== "kiosk") loadMobiles();
    setShare(what);
  };

  const person = personId && data.people.find((p) => p.id === personId);
  const cellKiosk = (cell && cell.kioskId && data.kiosks.find((k) => k.id === cell.kioskId)) || kiosk;
  const unsaved = otherUnsaved(month);

  return (
    <>
      <TopBar
        title="Roster"
        sub={byPerson ? who && who.name : kiosk.name}
        right={
          <>
            {loading && <Updating />}
            {(byPerson ? who : people.length > 0) && (
              <button className="icon-btn" onClick={() => openShare(byPerson ? who.id : "kiosk")} aria-label="Share this month">
                <Share2 size={20} />
              </button>
            )}
          </>
        }
      />
      <div className={"page" + (dirty ? " has-bar" : "")}>
        <OldFigures q={q} />
        {nav}
        <div className="mt">
          <Seg
            value={view}
            onChange={chooseView}
            options={[
              { value: "kiosk", label: "By kiosk" },
              { value: "person", label: "By person" },
            ]}
          />
        </div>
        {!byPerson && data.kiosks.length > 1 && (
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

        {byPerson ? (
          <RosterPerson
            p={who}
            people={data.people}
            names={shortNames(data.people)}
            unsaved={edits}
            dates={dates}
            month={month}
            today={data.today}
            kiosks={data.kiosks}
            valueOf={valueOf}
            editOf={editOf}
            employed={employed}
            offs={who ? offsOf(who) : null}
            admin={admin}
            dirty={dirty}
            loading={!fresh}
            onWho={chooseWho}
            onDay={(d) => setCell({ person: who, d, kioskId: kioskFor(who, d) })}
            onFill={() => {
              setFillAt(kioskFor(who));
              setPersonId(who.id);
            }}
            onCopy={() => copyLast([who])}
            onShare={() => openShare(who.id)}
            onOffs={(value) => saveOffs(who, value)}
          />
        ) : people.length === 0 ? (
          <Empty
            icon={Users}
            title="Nobody at this kiosk"
            text={admin ? `Choose ${kiosk.name} on the profile of each person who works here, or add someone from another kiosk.` : "Ask an admin to choose this kiosk on each person's profile, or add someone from another kiosk."}
            action={canCover.length ? <button className="btn" onClick={() => setAdding(true)}><UserPlus size={18} /> Add cover</button> : null}
          />
        ) : (
          <>
            <div className="row wrap mt" style={{ gap: 8 }}>
              <button className="btn secondary small" onClick={() => copyLast(own)} disabled={!fresh}>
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
          kiosk={cellKiosk}
          kiosks={data.kiosks}
          used={offsOf(cell.person).used}
          others={cell.kioskId ? othersAt(data.people, cell.person, cell.d, cellKiosk.id, valueOf) : null}
          onKiosk={cell.kioskId ? (id) => setCell({ ...cell, kioskId: id }) : null}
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
          kiosk={(byPerson && data.kiosks.find((k) => k.id === fillAt)) || kiosk}
          kiosks={data.kiosks}
          used={offsOf(person).used}
          valueOf={valueOf}
          employed={employed}
          onKiosk={byPerson ? setFillAt : null}
          onOpen={byPerson ? null : () => openMonth(person.id)}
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
      {share && (
        <ShareSheet
          key={share}
          what={share}
          data={data}
          month={month}
          kiosk={kiosk}
          people={people}
          order={byPerson ? data.people : people}
          admin={admin}
          mobiles={mobiles}
          onNext={openShare}
          onClose={() => setShare(null)}
        />
      )}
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
