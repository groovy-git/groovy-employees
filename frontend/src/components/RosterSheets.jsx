import { useEffect, useState } from "react";
import { CalendarDays, ChevronRight, Copy, Download, MessageCircle, Minus, Plus, Printer, Share2, Users } from "lucide-react";
import { useApp } from "../store";
import { fmtDateTime, monthLabel, plural } from "../lib/format";
import {
  SHIFTS, dayAt, dayOff, firstName, halves, isEvent, kioskTable, kioskText, overlap, overlapWords, parseDay, personTable, personText, shiftHere,
  shiftHours, shiftOf, shiftWords as words, splitDay, withShift,
} from "../lib/roster";
import { copyText, printHtml, tablePrintHtml, whatsappLink, whatsappText } from "../lib/print";
import { canSharePicture, copyPicture, kioskPicture, personPicture, rosterPicture, savePicture } from "../lib/rosterImage";
import { Chips, Field, Seg, Sheet } from "./ui";

/**
 * One date of one person. `onKiosk`, from a person's own month, lets the kiosk be chosen here too, and
 * `others` says who else is at it that day, which that screen can't show.
 */
export function CellSheet({ person, d, month, wd, v, edit, saved, kiosk, kiosks, used, others, onKiosk, onClose, onPick }) {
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
      <button key={key} type="button" className={"cal-opt" + (next === v ? " on" : "")} disabled={closed && !["", "O", "V", saved].includes(next)} onClick={() => onPick(next)}>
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
    const pay = s.key === "F" ? "" : h.kept ? ` · with the ${other[s.key]} at ${nameOf(h.kept)}: full day` : h.event ? " · and the event: half a day off" : " · half a day off";
    add(s.key, s.label, shiftHours(kiosk, s.key) + pay + from + (h.noEvent ? " · no event" : ""), h.v, s.key);
    // keeping the other half, or the event, is the usual wish; dropping it has to be asked for by name
    if (h.event) add(s.key + "-only", `${s.label} only`, `Half a day off · no event${h.instead.length ? " · nothing at " + h.instead.map(nameOf).join(" or ") : ""}`, s.key + kiosk.id, s.key);
    if (h.kept) add(s.key + "-only", `${s.label} only`, `Half a day off · nothing at ${[h.kept, ...h.instead].map(nameOf).join(" or ")}`, s.key + kiosk.id, s.key);
  });
  const shown = rows.map((r) => r.next);
  const eventHalves = ["M", "E"].map((s) => ({ key: "v" + s, shift: s, next: s + kiosk.id + ",V" })).filter((x) => !shown.includes(x.next));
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
      {onKiosk && choice.length > 1 && <Chips value={kiosk.id} onChange={onKiosk} options={choice.map((k) => ({ value: k.id, label: k.name + (k.active ? "" : " (closed)") }))} />}
      {others && (
        <div className="small muted" style={{ margin: "2px 2px 8px" }}>
          <Users size={13} style={{ verticalAlign: "-2px" }} /> {others.list.length ? others.list.join(", ") : ""}
          {others.gap && <span className="bad-text"> {others.list.length ? "· " : ""}{others.list.length ? others.gap : others.gap[0].toUpperCase() + others.gap.slice(1) + " at " + kiosk.name}</span>}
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
        </>
      )}
      <div className="section-label" style={{ marginBottom: 2 }}>Off, or at an event</div>
      {option("O", "Off", usesOff(1), "O", "O")}
      {option("V", "Event", person.offs === null ? "An event day" : `${usesOff(1)} · event pay`, "V", "V")}
      {!closed && eventHalves.map((x) => option(x.key, `${shiftOf(x.shift).label} here, and an event`, `${shiftHours(kiosk, x.shift)} · half a day off · event pay`, x.next, x.shift))}
      {v && option("clear", "Clear this date", "", "", "blank")}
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
 * `what` is "kiosk" or a person's id. `order` is whose roster comes after whose, for sending everyone their
 * own. `mobiles` is an admin's: { id: number }, null while it is being fetched. A manager's app has none.
 */
export function ShareSheet({ what, data, month, kiosk, people, order, admin, mobiles, onNext, onClose }) {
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
        <button className="btn secondary" onClick={() => printHtml(tablePrintHtml(person ? personTable(args) : kioskTable(args)))}>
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
