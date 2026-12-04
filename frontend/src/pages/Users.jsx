import { useEffect, useMemo, useState } from "react";
import { Plus, UserCog } from "lucide-react";
import { useApp } from "../store";
import { api } from "../lib/api";
import { useCachedFetch } from "../lib/cached";
import { READ } from "../lib/load";
import { runBusy } from "../lib/busy";
import { ROLE_LABEL } from "../lib/format";
import TopBar, { OldFigures, Updating } from "../components/TopBar";
import { Avatar, Button, Empty, Field, Seg, Sheet, SkeletonList, useConfirm } from "../components/ui";

export default function UsersPage() {
  const { toast, user } = useApp();
  const [edit, setEdit] = useState(null);
  const read = READ.users();
  const q = useCachedFetch(read.key, read.action, read.payload, (e) => toast(e.message, "error"));
  const { data: list, loading, fresh, reload: load } = q;

  // active first, then by name. The copy is because sort() would otherwise mutate state in place.
  const ordered = useMemo(
    () => (list ? [...list].sort((a, b) => (a.active ? 0 : 1) - (b.active ? 0 : 1) || String(a.name || "").localeCompare(String(b.name || ""))) : null),
    [list],
  );

  return (
    <>
      <TopBar title="Logins" back="more" right={loading && list ? <Updating /> : null} />
      <div className="page">
        <OldFigures q={q} />
        <p className="small muted" style={{ marginTop: 0 }}>
          An <b>admin</b> sees everything, including every salary. A <b>manager</b> makes the roster and sees nothing about pay. A <b>salesperson</b> sees only their own roster, slips and details.
        </p>
        {!list ? (
          <SkeletonList />
        ) : ordered.length === 0 ? (
          <Empty icon={UserCog} title="No logins" />
        ) : (
          <div className="list">
            {ordered.map((u) => (
              <button key={u.id} className="list-item" onClick={() => (fresh ? setEdit(u) : toast("Still updating. Try again in a moment.", "warn"))} style={u.active ? null : { opacity: 0.55 }}>
                <Avatar name={u.name} gold={u.id === user.id} />
                <div className="grow">
                  <div className="title">
                    {u.name} {u.id === user.id && <span className="muted small">(you)</span>}
                  </div>
                  <div className="sub ellipsis">
                    {u.email}
                    {u.role === "salesperson" ? (u.employee ? ` · Emp No. ${u.employee.emp_no}` : " · no employee") : ""}
                  </div>
                </div>
                {!u.active && <span className="badge bad">Inactive</span>}
                {u.role === "salesperson" && (!u.employee || u.employee.left) && <span className="badge bad">{u.employee ? "Left" : "No employee"}</span>}
                <span className={"badge" + (u.role === "owner" ? " gold" : "")}>{ROLE_LABEL[u.role] || "No role"}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <button className="fab" onClick={() => setEdit({ name: "", email: "", phone: "", role: "" })}>
        <Plus size={20} /> Add login
      </button>
      <UserSheet
        u={edit}
        taken={(list || []).filter((x) => x.role === "salesperson" && (!edit || x.id !== edit.id)).map((x) => x.employee_id)}
        onClose={() => setEdit(null)}
        onSaved={() => {
          setEdit(null);
          load();
        }}
      />
    </>
  );
}

function UserSheet({ u, taken, onClose, onSaved }) {
  const { toast, user } = useApp();
  const [f, setF] = useState(u || {});
  const [pwd, setPwd] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, confirmNode] = useConfirm();
  // the employees, for a salesperson's login: kept with the Employees screen's own list
  const er = READ.employees();
  const { data: emps } = useCachedFetch(er.key, er.action, er.payload, () => {});
  useEffect(() => {
    setF(u || {});
    setPwd("");
  }, [u]);
  if (!u) return null;
  const self = u.id === user.id;
  const sales = f.role === "salesperson";
  // those still here and without a login of their own, by Emp No.; this login's own stays a choice
  const choices = (emps || [])
    .filter((e) => e.id === f.employee_id || (e.status !== "left" && !taken.includes(e.id)))
    .sort((a, b) => Number(a.emp_no) - Number(b.emp_no));
  const pick = (id) => {
    const e = (emps || []).find((x) => x.id === id);
    const was = (emps || []).find((x) => x.id === f.employee_id) || {};
    // what came from the employee chosen before goes with them; what the admin typed stays
    const keep = (k) => (f[k] && f[k] !== was[k] ? f[k] : "");
    if (!e) return setF({ ...f, employee_id: 0, email: keep("email"), phone: keep("phone") });
    setF({ ...f, employee_id: e.id, name: e.name, email: keep("email") || e.email || "", phone: keep("phone") || e.phone || "" });
  };
  const save = () => {
    if (!f.role) return toast("Choose Admin, Manager or Salesperson", "error");
    if (sales && !f.employee_id) return toast("Choose the employee this login is for", "error");
    run("saveUser", { ...f, employee_id: sales ? f.employee_id : 0, password: pwd || undefined });
  };

  const run = async (action, payload) => {
    setBusy(true);
    try {
      const r = await runBusy(action === "deleteUser" ? "Deleting login…" : "Saving login…", () => api(action, payload));
      toast(r.message, "success");
      onSaved();
    } catch (e) {
      toast(e.message, "error", 4000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={u.id ? "Edit login" : "Add login"}
      footer={<Button className="block big" loading={busy} onClick={save}>Save</Button>}
    >
      <div className="field">
        <label>Role</label>
        {self ? (
          <div className="small muted">{ROLE_LABEL[u.role]}. You can't change your own role; another admin can.</div>
        ) : (
          <>
            {/* nothing is chosen for a new login: an admin by accident would see every salary */}
            <Seg
              value={f.role || ""}
              onChange={(role) => setF({ ...f, role })}
              options={[
                { value: "salesperson", label: "Salesperson" },
                { value: "manager", label: "Manager" },
                { value: "owner", label: "Admin" },
              ]}
            />
            <div className="hint">
              {f.role === "owner"
                ? "Sees and changes everything, including every salary."
                : f.role === "manager"
                  ? "Makes the roster for every kiosk. No salaries, slips, employee profiles or settings."
                  : sales
                    ? "Sees only their own roster, who works with them, their paid offs, their final salary slips and their details. No Forgot password: if they forget it, set a new one here."
                    : "Choose one."}
              {u.id && f.role !== u.role ? " They will be logged out and log in again." : ""}
            </div>
          </>
        )}
      </div>
      {sales && (
        <Field label="Employee" hint={u.id && u.employee_id && f.employee_id !== u.employee_id ? "Another employee: they will be logged out." : "Whose roster, slips and details this login shows."}>
          <select className="input" value={f.employee_id || ""} onChange={(e) => pick(Number(e.target.value))} disabled={!emps}>
            <option value="">{emps ? "Choose the employee" : "Loading…"}</option>
            {choices.map((e) => (
              <option key={e.id} value={e.id}>
                {e.emp_no} · {e.name}
                {e.status === "left" ? " (left)" : ""}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Name">
        <input className="input" value={f.name || ""} onChange={(e) => setF({ ...f, name: e.target.value })} autoCapitalize="words" />
      </Field>
      <Field label="Email (used to log in)">
        <input className="input" type="email" inputMode="email" value={f.email || ""} onChange={(e) => setF({ ...f, email: e.target.value })} />
      </Field>
      <Field label="Mobile (optional)">
        <input className="input" type="tel" inputMode="tel" value={f.phone || ""} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      </Field>
      <Field
        label={u.id ? "New password (leave empty to keep)" : "Password"}
        hint={sales && u.id ? "Forgotten? Type a new one, save, and share it with them privately." : "At least 6 characters. Share it with them privately."}
      >
        <input className="input" type="text" autoComplete="new-password" value={pwd} onChange={(e) => setPwd(e.target.value)} />
      </Field>
      {u.id && !self && (
        <div className="grid-2 mt">
          <button className="btn secondary" disabled={busy} onClick={() => run("toggleUser", { id: u.id })}>
            {u.active ? "Deactivate" : "Activate"}
          </button>
          <button
            className="btn danger"
            disabled={busy}
            onClick={async () => (await confirm({ title: `Delete ${u.name}'s login?`, text: "They will no longer be able to log in. This cannot be undone.", okText: "Delete", danger: true })) && run("deleteUser", { id: u.id })}
          >
            Delete
          </button>
        </div>
      )}
      {confirmNode}
    </Sheet>
  );
}
