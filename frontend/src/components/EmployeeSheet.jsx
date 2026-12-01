import { useEffect, useState } from "react";
import { useApp } from "../store";
import { api } from "../lib/api";
import { runBusy } from "../lib/busy";
import { cachedData, track } from "../lib/cached";
import { istDate } from "../lib/format";
import { Button, DateField, Field, MoneyInput, Seg, Sheet, useConfirm } from "./ui";
import { LineList } from "./Lines";

export const NEW_EMPLOYEE = { emp_no: "", name: "", designation: "", location: "", dob: "", doj: "", phone: "", alt_phone: "", email: "", address: "", pay_type: "monthly", base_salary: "", day_rate: "", paid_holidays: "", kiosk_id: 0, recurring: [], notes: "" };

// values already used, offered as you type so "Kondhwa" is not also "kondhwa" and "Kondwa"
function Suggest({ id, values }) {
  return (
    <datalist id={id}>
      {[...new Set(values.filter(Boolean))].sort().map((v) => (
        <option key={v} value={v} />
      ))}
    </datalist>
  );
}

/**
 * Add or edit an employee. `e` is the employee (NEW_EMPLOYEE for a new one), null closes the sheet;
 * `all` is the current list, for the suggestions. onSaved gets the saved employee, or null after a delete.
 */
export default function EmployeeSheet({ e, all = [], onClose, onSaved }) {
  const { toast, inr, settings } = useApp();
  const [f, setF] = useState(e || {});
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(null);
  const [confirm, confirmNode] = useConfirm();
  useEffect(() => setF(e || {}), [e]);
  const [kiosks, setKiosks] = useState(() => cachedData("kiosks") || []);
  const open = !!e;
  useEffect(() => {
    if (!open) return;
    let live = true;
    // if this fails the choice shows only the kiosk they have, and saving keeps it
    const kept = cachedData("kiosks");
    if (kept) setKiosks(kept);
    track("kiosks", api("listKiosks").then((r) => r.data))
      .then((r) => live && setKiosks(r.d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open]);
  if (!e) return null;
  const set = (k) => (ev) => setF({ ...f, [k]: ev.target.value });
  const salaryDays = Number(settings.salary_days) || 30;
  const base = Number(f.base_salary) || 0;
  // paid a monthly salary, or only for the event days they work (then there is no base to ask for)
  const eventPaid = f.pay_type === "event";
  // paid holidays a month: their own number, or the one in Settings when the box is left blank
  const usualHolidays = Number(settings.paid_holidays) || 0;
  const ownHolidays = String(f.paid_holidays ?? "").trim();
  const holidays = ownHolidays !== "" && !isNaN(Number(ownHolidays)) ? Number(ownHolidays) : usualHolidays;
  // the roles from Settings. Someone whose role is no longer on that list (or was typed before there
  // was one) keeps it as a choice of their own, so opening and saving them never changes their role.
  const roles = String(settings.roles || "").split("\n").map((r) => r.trim()).filter(Boolean);
  const ownRole = e.designation && !roles.includes(e.designation) ? e.designation : "";

  const run = async (label, action, payload, done) => {
    setBusy(true);
    try {
      const r = await runBusy(label, () => api(action, payload));
      toast(r.message, "success");
      done(r.data);
    } catch (ex) {
      toast(ex.message, "error", 4000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      full
      onClose={onClose}
      title={e.id ? "Edit employee" : "Add employee"}
      footer={<Button className="block big" loading={busy} onClick={() => run("Saving employee…", "saveEmployee", f, onSaved)}>Save</Button>}
    >
      <div className="grid-2">
        <Field label="Emp No." hint="Their id in the Groovy Kiosk sheet">
          <input className="input" inputMode="numeric" value={f.emp_no ?? ""} onChange={(ev) => setF({ ...f, emp_no: ev.target.value.replace(/\D/g, "") })} />
        </Field>
        <Field label="Date of joining">
          <DateField value={f.doj} onChange={set("doj")} aria-label="Date of joining" />
        </Field>
      </div>
      <Field label="Full name">
        <input className="input" value={f.name || ""} onChange={set("name")} autoCapitalize="words" />
      </Field>
      <Field label="Role" hint={ownRole && f.designation === ownRole ? "This role is not on the list in Settings. It is kept until you choose another." : "Add more roles in More → Settings → Roles"}>
        <select className="input" value={f.designation || ""} onChange={set("designation")}>
          <option value="" disabled>
            Choose a role
          </option>
          {roles.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
          {ownRole && <option value={ownRole}>{ownRole}</option>}
        </select>
      </Field>
      <Field label="Location (optional)">
        <input className="input" list="ge-locations" value={f.location || ""} onChange={set("location")} placeholder="Kiosk or office" autoCapitalize="words" />
      </Field>
      <Suggest id="ge-locations" values={all.map((x) => x.location)} />
      <Field label="Kiosk, for the roster" hint={f.kiosk_id ? "They are on this kiosk's roster. They can still be given shifts at another one." : "Choose one to put them on the roster. Add kiosks in More → Kiosks."}>
        <select className="input" value={String(f.kiosk_id || 0)} onChange={(ev) => setF({ ...f, kiosk_id: Number(ev.target.value) })}>
          <option value="0">Not on the roster</option>
          {kiosks
            .filter((k) => k.active || k.id === e.kiosk_id)
            .map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
                {k.active ? "" : " (closed)"}
              </option>
            ))}
          {f.kiosk_id > 0 && !kiosks.some((k) => k.id === f.kiosk_id) && <option value={f.kiosk_id}>{e.kiosk_name || "Current kiosk"}</option>}
        </select>
      </Field>

      <div className="field">
        <label>Paid</label>
        <Seg
          value={eventPaid ? "event" : "monthly"}
          onChange={(v) => setF({ ...f, pay_type: v })}
          options={[
            { value: "monthly", label: "Monthly salary" },
            { value: "event", label: "Per event day" },
          ]}
        />
        <div className="hint">
          {eventPaid
            ? "Paid only for the event days they work. No base salary, and no slip in a month without events."
            : `A fixed salary every month${holidays ? `, with ${holidays} paid holiday${holidays === 1 ? "" : "s"}` : ""}.`}
        </div>
      </div>
      {eventPaid ? (
        <Field label="Rate per event day" hint="Their slip is the days worked × this rate. It can be changed on each slip.">
          <MoneyInput value={String(f.day_rate || "")} onChange={(v) => setF({ ...f, day_rate: v })} />
        </Field>
      ) : (
        <>
          <Field label="Monthly base salary" hint={base > 0 ? `One day's salary: ${inr(Math.round((base / salaryDays) * 100) / 100)} (base ÷ ${salaryDays})` : null}>
            <MoneyInput value={String(f.base_salary || "")} onChange={(v) => setF({ ...f, base_salary: v })} />
          </Field>
          <Field
            label="Paid holidays a month"
            hint={
              ownHolidays === ""
                ? `Leave blank to use the usual ${usualHolidays} (More → Settings).`
                : holidays
                  ? `Days off beyond ${holidays} are unpaid. A holiday not taken is paid as an extra day.`
                  : "Every day off is unpaid."
            }
          >
            <input className="input" inputMode="decimal" value={f.paid_holidays ?? ""} placeholder={String(usualHolidays)} onChange={(ev) => setF({ ...f, paid_holidays: ev.target.value.replace(/[^\d.]/g, "") })} />
          </Field>
          <Field label="Rate per event day (optional)" hint="Only if they also work at events, on top of their salary.">
            <MoneyInput value={String(f.day_rate || "")} onChange={(v) => setF({ ...f, day_rate: v })} />
          </Field>
        </>
      )}

      <div className="section-label" style={{ marginLeft: 0 }}>Contact</div>
      <div className="grid-2">
        <Field label="Mobile">
          <input className="input" type="tel" inputMode="tel" value={f.phone || ""} onChange={set("phone")} />
        </Field>
        <Field label="Alternative number (optional)">
          <input className="input" type="tel" inputMode="tel" value={f.alt_phone || ""} onChange={set("alt_phone")} />
        </Field>
      </div>
      <Field label="Date of birth">
        <DateField value={f.dob} max={istDate(-1)} onChange={set("dob")} aria-label="Date of birth" />
      </Field>
      <Field label="Email" hint="Salary slips are emailed here">
        <input className="input" type="email" inputMode="email" value={f.email || ""} onChange={set("email")} />
      </Field>
      <Field label="Address (optional)">
        <textarea className="input" value={f.address || ""} onChange={set("address")} />
      </Field>

      <div className="section-label" style={{ marginLeft: 0 }}>Added every month</div>
      <div className="card" style={{ padding: "4px 14px" }}>
        <LineList kind="earning" lines={f.recurring || []} onChange={(recurring) => setF({ ...f, recurring })} />
      </div>
      <div className="section-label" style={{ marginLeft: 0 }}>Deducted every month</div>
      <div className="card" style={{ padding: "4px 14px" }}>
        <LineList kind="deduction" lines={f.recurring || []} onChange={(recurring) => setF({ ...f, recurring })} />
      </div>
      <div className="hint small muted" style={{ margin: "6px 0 12px" }}>Fixed lines, such as a travel allowance, are filled into each new slip. They can still be changed on the slip.</div>

      <Field label="Notes (optional)">
        <textarea className="input" value={f.notes || ""} onChange={set("notes")} />
      </Field>

      {e.id && (
        <div className="grid-2 mt">
          {e.status === "left" ? (
            <button className="btn secondary" disabled={busy} onClick={() => run("Saving…", "setEmployeeStatus", { id: e.id, status: "active" }, onSaved)}>
              Mark as active again
            </button>
          ) : (
            <button className="btn secondary" disabled={busy} onClick={() => setLeaving(istDate())}>
              Mark as left
            </button>
          )}
          <button
            className="btn danger"
            disabled={busy || e.slips > 0}
            onClick={async () => (await confirm({ title: `Delete ${e.name}?`, text: "This cannot be undone.", okText: "Delete", danger: true })) && run("Deleting employee…", "deleteEmployee", { id: e.id }, () => onSaved(null))}
          >
            Delete
          </button>
        </div>
      )}
      {e.slips > 0 && <div className="tiny muted mt">Has salary slips — mark as left instead of deleting, so the slips stay.</div>}

      <Sheet
        open={leaving !== null}
        onClose={() => setLeaving(null)}
        title={`${e.name} has left`}
        footer={
          <Button
            className="block big"
            loading={busy}
            onClick={() =>
              run("Saving…", "setEmployeeStatus", { id: e.id, status: "left", dol: leaving }, (d) => {
                setLeaving(null);
                onSaved(d);
              })
            }
          >
            Mark as left
          </Button>
        }
      >
        <Field label="Last working day" hint="They stay on the payroll up to and including this month. Their slips are kept.">
          <DateField value={leaving || ""} min={e.doj} onChange={(ev) => setLeaving(ev.target.value)} aria-label="Last working day" />
        </Field>
      </Sheet>
      {confirmNode}
    </Sheet>
  );
}
