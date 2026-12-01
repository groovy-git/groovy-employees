import { useEffect, useState } from "react";
import { Plus, Store } from "lucide-react";
import { useApp } from "../store";
import { api } from "../lib/api";
import { useCachedFetch } from "../lib/cached";
import { READ } from "../lib/load";
import { runBusy } from "../lib/busy";
import { fmtTime, plural } from "../lib/format";
import TopBar, { OldFigures, Updating } from "../components/TopBar";
import { Button, Empty, Field, Sheet, SkeletonList, useConfirm } from "../components/ui";

const NEW_KIOSK = { name: "", open: "", mid: "", close: "" };

const toMin = (t) => (/^\d{2}:\d{2}$/.test(t || "") ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : null);

// "08:30" and "21:30" → "15:00", the way the server works it out when the box is left blank
function halfway(open, close) {
  const a = toMin(open);
  const b = toMin(close);
  if (a === null || b === null || b <= a) return "";
  const m = Math.round((a + b) / 2);
  return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
}

export default function Kiosks() {
  const { toast } = useApp();
  const [edit, setEdit] = useState(null);
  const read = READ.kiosks();
  const q = useCachedFetch(read.key, read.action, read.payload, (e) => toast(e.message, "error"));
  const { data: list, loading, fresh, reload } = q;
  const ordered = list ? [...list].sort((a, b) => b.active - a.active || a.name.localeCompare(b.name)) : null;

  return (
    <>
      <TopBar title="Kiosks" back="more" right={loading && list ? <Updating /> : null} />
      <div className="page">
        <OldFigures q={q} />
        <p className="small muted" style={{ marginTop: 0 }}>
          The timings make the shifts on the roster. Choose each person's kiosk on their profile.
        </p>
        {!ordered ? (
          <SkeletonList rows={2} />
        ) : ordered.length === 0 ? (
          <Empty icon={Store} title="No kiosks yet" text="Add each kiosk with its opening and closing time." />
        ) : (
          <div className="list">
            {ordered.map((k) => (
              <button key={k.id} className="list-item" onClick={() => (fresh ? setEdit(k) : toast("Still updating. Try again in a moment.", "warn"))} style={k.active ? null : { opacity: 0.55 }}>
                <div className="avatar">
                  <Store size={20} />
                </div>
                <div className="grow">
                  <div className="title ellipsis">{k.name}</div>
                  <div className="sub">
                    {fmtTime(k.open)} – {fmtTime(k.close)} · half shifts change at {fmtTime(k.mid)}
                  </div>
                </div>
                {k.active ? <span className="badge">{plural("person", k.people).replace("persons", "people")}</span> : <span className="badge bad">Closed</span>}
              </button>
            ))}
          </div>
        )}
      </div>
      <button className="fab" onClick={() => setEdit(NEW_KIOSK)}>
        <Plus size={20} /> Add kiosk
      </button>
      <KioskSheet
        k={edit}
        onClose={() => setEdit(null)}
        onSaved={() => {
          setEdit(null);
          reload();
        }}
      />
    </>
  );
}

function KioskSheet({ k, onClose, onSaved }) {
  const { toast } = useApp();
  const [f, setF] = useState(k || NEW_KIOSK);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmNode] = useConfirm();
  useEffect(() => setF(k || NEW_KIOSK), [k]);
  if (!k) return null;
  const set = (key) => (e) => setF({ ...f, [key]: e.target.value });

  // the change of shift follows the timings, unless it was set by hand
  const setTime = (key) => (e) => {
    const next = { ...f, [key]: e.target.value };
    if (!f.mid || f.mid === halfway(f.open, f.close)) next.mid = halfway(next.open, next.close);
    setF(next);
  };

  const run = async (label, action, payload) => {
    setBusy(true);
    try {
      const r = await runBusy(label, () => api(action, payload));
      toast(r.message, "success");
      onSaved();
    } catch (e) {
      toast(e.message, "error", 4000);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async () => {
    if (k.active && !(await confirm({ title: `Close ${k.name}?`, text: "It can't be given new shifts. Rosters already made stay as they are, and you can open it again.", okText: "Close kiosk" }))) return;
    run("Saving kiosk…", "toggleKiosk", { id: k.id });
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={k.id ? "Edit kiosk" : "Add kiosk"}
      footer={<Button className="block big" loading={busy} onClick={() => run("Saving kiosk…", "saveKiosk", f)}>Save</Button>}
    >
      <Field label="Name">
        <input className="input" value={f.name} maxLength={40} onChange={set("name")} autoCapitalize="words" />
      </Field>
      <div className="grid-2">
        <Field label="Opens">
          <input className="input" type="time" value={f.open} onChange={setTime("open")} />
        </Field>
        <Field label="Closes">
          <input className="input" type="time" value={f.close} onChange={setTime("close")} />
        </Field>
      </div>
      <Field label="Half shifts change at" hint="When the morning shift ends and the evening shift starts.">
        <input className="input" type="time" value={f.mid} onChange={set("mid")} />
      </Field>
      {toMin(f.open) !== null && toMin(f.mid) !== null && toMin(f.close) !== null && (
        <div className="days-sum small">
          <span>Full <b>{fmtTime(f.open)} – {fmtTime(f.close)}</b></span>
          <span>Morning <b>{fmtTime(f.open)} – {fmtTime(f.mid)}</b></span>
          <span>Evening <b>{fmtTime(f.mid)} – {fmtTime(f.close)}</b></span>
        </div>
      )}
      {k.id && (
        <>
          <p className="tiny muted">New timings show on every month of the roster, past ones too. Pay doesn't change: a full shift is a day and a half shift is half a day, whatever the hours.</p>
          <button className="btn secondary block" disabled={busy} onClick={toggle}>
            {k.active ? "Close this kiosk" : "Open it again"}
          </button>
        </>
      )}
      {confirmNode}
    </Sheet>
  );
}
