import { useState } from "react";
import { Pencil, Phone, MessageCircle, Mail, FilePlus2, ChevronLeft, ChevronRight, ReceiptText } from "lucide-react";
import { useApp } from "../store";
import { api } from "../lib/api";
import { useCachedFetch } from "../lib/cached";
import { READ } from "../lib/load";
import { employeeGone, employeeSaved, slipSaved } from "../lib/patch";
import { runBusy } from "../lib/busy";
import { navigate, goBack } from "../lib/router";
import { fmtDate, lastMonth, monthLabel, shiftMonth, tenure, thisMonth } from "../lib/format";
import { whatsappLink } from "../lib/print";
import TopBar, { OldFigures, Updating } from "../components/TopBar";
import { Avatar, Button, Empty, Sheet, SkeletonList } from "../components/ui";
import EmployeeSheet from "../components/EmployeeSheet";
import SlipBadge from "../components/SlipBadge";

const days = (n) => `${n} ${n === 1 ? "day" : "days"}`;

// the one thing worth knowing about a past slip at a glance: event days, unpaid leave, or days off
function slipNote(s) {
  const event = s.event_days > 0 ? `${days(s.event_days)} at events` : "";
  if (s.pay_type === "event") return event || "No event days";
  const off = s.unpaid_days > 0 ? `${days(s.unpaid_days)} unpaid` : `${days(s.days_off)} off`;
  return [off, event].filter(Boolean).join(" · ");
}

export default function EmployeeDetail({ id }) {
  const { toast, inr, settings } = useApp();
  const [edit, setEdit] = useState(null); // the employee as they were when Edit was tapped
  const [pick, setPick] = useState(false);
  const onError = (e) => toast(e.message, "error");
  const read = READ.employees();
  const people = useCachedFetch(read.key, read.action, read.payload, onError);
  const { data: list, loading, reload, fresh } = people;
  const theirs = READ.employeeSlips(id);
  const { data: slips, reload: reloadSlips, fresh: slipsFresh } = useCachedFetch(theirs.key, theirs.action, theirs.payload, onError);
  const e = list ? list.find((x) => x.id === id) : null;

  if (!list)
    return (
      <>
        <TopBar title="Employee" back="employees" />
        <div className="page"><SkeletonList rows={3} height={90} /></div>
      </>
    );
  if (!e)
    return (
      <>
        <TopBar title="Employee" back="employees" />
        <div className="page">
          <Empty title="Employee not found" text="They may have been deleted." action={<button className="btn" onClick={() => navigate("employees", { replace: true })}>All employees</button>} />
        </div>
      </>
    );

  const salaryDays = Number(settings.salary_days) || 30;
  const info = [
    ["Joined", `${fmtDate(e.doj)} · ${tenure(e.doj)}`],
    e.status === "left" && ["Left", e.dol ? fmtDate(e.dol) : "Yes"],
    e.kiosk_name && ["Roster", e.kiosk_name],
    e.dob && ["Born", fmtDate(e.dob)],
    e.phone && ["Mobile", e.phone],
    e.alt_phone && ["Alt. mobile", <a href={`tel:${e.alt_phone}`}>{e.alt_phone}</a>],
    e.email && ["Email", e.email],
    e.address && ["Address", e.address],
    e.notes && ["Notes", e.notes],
  ].filter(Boolean);

  return (
    <>
      <TopBar
        title={e.name}
        sub={`Emp No. ${e.emp_no}`}
        back="employees"
        right={
          <>
            {loading && <Updating />}
            {/* not before the fresh answer: saving writes the whole profile, and an old one would undo newer changes */}
            <button className="icon-btn" disabled={!fresh} onClick={() => setEdit(e)} aria-label="Edit employee">
              <Pencil size={20} />
            </button>
          </>
        }
      />
      <div className="page">
        <OldFigures q={people} />
        <div className="card">
          <div className="row">
            <Avatar name={e.name} gold />
            <div className="grow">
              <div className="bold serif" style={{ fontSize: 17 }}>{e.name}</div>
              <div className="small muted">{[e.designation, e.location].filter(Boolean).join(" · ")}</div>
            </div>
            {e.status === "left" && <span className="badge bad">Left</span>}
          </div>
          <div className="divider" />
          {info.map(([k, v]) => (
            <div key={k} className="kv small">
              <span className="k">{k}</span>
              <span className="right" style={{ overflowWrap: "anywhere" }}>{v}</span>
            </div>
          ))}
          {(e.phone || e.email) && (
            <div className="row wrap mt">
              {e.phone && (
                <a className="btn secondary small" href={`tel:${e.phone}`}>
                  <Phone size={16} /> Call
                </a>
              )}
              {e.phone && (
                <a className="btn wa small" href={whatsappLink(e.phone, "")} target="_blank" rel="noreferrer">
                  <MessageCircle size={16} /> WhatsApp
                </a>
              )}
              {e.email && (
                <a className="btn secondary small" href={`mailto:${e.email}`}>
                  <Mail size={16} /> Email
                </a>
              )}
            </div>
          )}
        </div>

        <div className="card">
          {e.pay_type === "event" ? (
            // no base: paid for the event days worked, and only in a month there were some
            <>
              <div className="card-title">
                <h3>Pay</h3>
                <span className="badge gold">Per event day</span>
              </div>
              <div className="kv">
                <span className="k">Rate per event day</span>
                <b className="money">{inr(e.day_rate)}</b>
              </div>
              <div className="small muted">No base salary. A slip is made only for a month they worked.</div>
            </>
          ) : (
            <>
              <div className="card-title">
                <h3>Salary</h3>
                <span className="small muted">{inr(Math.round((e.base_salary / salaryDays) * 100) / 100)} a day</span>
              </div>
              <div className="kv">
                <span className="k">Base salary, per month</span>
                <b className="money">{inr(e.base_salary)}</b>
              </div>
              <div className="kv small">
                <span className="k">Paid holidays a month</span>
                <span>{e.paid_holidays !== "" && e.paid_holidays != null ? e.paid_holidays : `${Number(settings.paid_holidays) || 0} (usual)`}</span>
              </div>
              {e.day_rate > 0 && (
                <div className="kv small">
                  <span className="k">Event day, when they work one</span>
                  <span className="money">{inr(e.day_rate)}</span>
                </div>
              )}
            </>
          )}
          {e.recurring.map((l, i) => (
            <div key={i} className="kv small">
              <span className="k">{l.label} · every month</span>
              <span className={"money " + (l.kind === "deduction" ? "bad-text" : "ok-text")}>
                {l.kind === "deduction" ? "−" : "+"}
                {inr(l.amount)}
              </span>
            </div>
          ))}
        </div>

        <div className="section-label">Salary slips</div>
        {!slips ? (
          <SkeletonList rows={2} />
        ) : slips.length === 0 ? (
          <div className="card muted small">No slips yet.</div>
        ) : (
          <div className="list">
            {slips.map((s) => (
              <button key={s.id} className="list-item" onClick={() => navigate("slips/" + s.id)}>
                <div className="avatar"><ReceiptText size={20} /></div>
                <div className="grow">
                  <div className="title">{s.month_label}</div>
                  <div className="sub">{slipNote(s)}</div>
                </div>
                <div className="right">
                  <b className="money">{inr(s.net_salary)}</b>
                  <div><SlipBadge slip={s} /></div>
                </div>
              </button>
            ))}
          </div>
        )}
        <button className="btn secondary block mt" disabled={!slipsFresh} onClick={() => setPick(true)}>
          <FilePlus2 size={18} /> New slip
        </button>
      </div>

      <EmployeeSheet
        e={edit}
        all={list}
        onClose={() => setEdit(null)}
        onSaved={(saved) => {
          setEdit(null);
          if (saved === null) {
            employeeGone(id);
            return goBack("employees"); // deleted
          }
          employeeSaved(saved);
          reload();
        }}
      />
      <NewSlipSheet open={pick} employee={e} taken={(slips || []).map((s) => s.month)} onClose={() => setPick(false)} onMade={reloadSlips} />
    </>
  );
}

// which month the new slip is for — last month unless they say otherwise
function NewSlipSheet({ open, employee, taken, onClose, onMade }) {
  const { toast } = useApp();
  const [month, setMonth] = useState(lastMonth);
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const has = taken.includes(month);
  const make = async () => {
    setBusy(true);
    try {
      const r = await runBusy("Preparing the slip…", () => api("saveSlip", { employee_id: employee.id, month }));
      slipSaved(r.data);
      onMade();
      onClose();
      navigate("slips/" + r.data.slip.id);
    } catch (ex) {
      toast(ex.message, "error", 4000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="New salary slip"
      footer={<Button className="block big" loading={busy} disabled={has} onClick={make}>{has ? "Already has a slip for this month" : `Prepare slip for ${monthLabel(month, true)}`}</Button>}
    >
      <p className="small muted" style={{ marginTop: 0 }}>Which month is the salary for?</p>
      <div className="month-nav">
        <button className="icon-btn soft" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Earlier month">
          <ChevronLeft />
        </button>
        <h2>{monthLabel(month)}</h2>
        <button className="icon-btn soft" disabled={month >= thisMonth()} onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Later month">
          <ChevronRight />
        </button>
      </div>
    </Sheet>
  );
}
