import { IdCard } from "lucide-react";
import { useApp } from "../store";
import { useCachedFetch } from "../lib/cached";
import { READ } from "../lib/load";
import { fmtDate } from "../lib/format";
import TopBar, { OldFigures, Updating } from "../components/TopBar";
import { Empty, SkeletonList } from "../components/ui";

/** What the company has on file about a salesperson, to read. Nothing about pay. */
export default function MyDetails() {
  const { toast } = useApp();
  const read = READ.myDetails();
  const q = useCachedFetch(read.key, read.action, read.payload, (e) => toast(e.message, "error"));
  const { data: e, loading } = q;

  const rows = e
    ? [
        ["Emp No.", e.emp_no],
        ["Name", e.name],
        ["Role", e.designation],
        ["Location", e.location],
        ["Kiosk", e.kiosk],
        ["Paid", e.paid === "event" ? "Per event day" : "Monthly salary"],
        ["Joined", e.doj ? fmtDate(e.doj) : ""],
        ["Date of birth", e.dob ? fmtDate(e.dob) : ""],
        ["Mobile", e.phone],
        ["Second mobile", e.alt_phone],
        ["Email", e.email],
        ["Address", e.address],
      ]
    : [];

  return (
    <>
      <TopBar title="My details" back="more" right={loading && e ? <Updating /> : null} />
      <div className="page">
        <OldFigures q={q} />
        {!e ? (
          <SkeletonList rows={6} height={40} />
        ) : !e.name ? (
          <Empty icon={IdCard} title="No details" />
        ) : (
          <div className="card">
            {rows.map(([k, v]) => (
              <div key={k} className="kv" style={{ padding: "7px 0", borderBottom: "1px solid var(--line)" }}>
                <span className="k">{k}</span>
                <span className="right" style={{ whiteSpace: "pre-wrap", textAlign: "right" }}>{v === "" || v === null || v === undefined ? <span className="muted">—</span> : String(v)}</span>
              </div>
            ))}
          </div>
        )}
        <div className="tiny muted center mt">Something wrong or out of date? Tell an admin, who can change it.</div>
      </div>
    </>
  );
}
