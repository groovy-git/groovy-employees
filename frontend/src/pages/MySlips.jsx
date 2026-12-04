import { useState } from "react";
import { ChevronRight, Download, FileText } from "lucide-react";
import { useApp } from "../store";
import { api } from "../lib/api";
import { useCachedFetch } from "../lib/cached";
import { READ } from "../lib/load";
import { runBusy } from "../lib/busy";
import { base64Blob, downloadBlob } from "../lib/files";
import TopBar, { OldFigures, Updating } from "../components/TopBar";
import { Empty, Sheet, SkeletonList } from "../components/ui";

/**
 * A salesperson's own salary slips: the final ones only, newest first. Each opens as it was emailed, and
 * its PDF can be saved. A slip still being worked on isn't shown until it is final.
 */
export default function MySlips() {
  const { toast, inr } = useApp();
  const read = READ.mySlips();
  const q = useCachedFetch(read.key, read.action, read.payload, (e) => toast(e.message, "error"));
  const { data, loading } = q;
  const [open, setOpen] = useState(null); // { brief, text }

  const show = async (s) => {
    try {
      const r = await runBusy("Opening the slip…", () => api("mySlip", { id: s.id }));
      setOpen(r.data);
    } catch (ex) {
      toast(ex.message, "error", 4000);
    }
  };

  return (
    <>
      <TopBar title="My salary slips" right={loading && data ? <Updating /> : null} />
      <div className="page">
        <OldFigures q={q} />
        {!data ? (
          <SkeletonList rows={4} />
        ) : data.length === 0 ? (
          <Empty icon={FileText} title="No slips yet" text="Your slip shows here once it is final. It is also emailed to you." />
        ) : (
          <div className="list">
            {data.map((s) => (
              <button key={s.id} className="list-item" onClick={() => show(s)}>
                <div className="avatar">
                  <FileText size={20} />
                </div>
                <div className="grow">
                  <div className="title">{s.month_label}</div>
                  <div className="sub">{s.pay_type === "event" ? "Paid per event day" : "Monthly salary"}</div>
                </div>
                <b className="money">{inr(s.net_salary)}</b>
                <ChevronRight size={18} color="var(--muted)" />
              </button>
            ))}
          </div>
        )}
        <div className="tiny muted center mt">Only you can see your slips here. Something not right? Tell an admin.</div>
      </div>
      {open && <SlipSheet d={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SlipSheet({ d, onClose }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const pdf = async () => {
    setBusy(true);
    try {
      const r = await runBusy("Making the PDF…", () => api("mySlipPdf", { id: d.slip.id }));
      const blob = base64Blob(r.data.base64, "application/pdf");
      const file = typeof File === "function" ? new File([blob], r.data.name, { type: "application/pdf" }) : null;
      // a phone: its share menu, to save it or send it on. Elsewhere: downloaded.
      const phone = window.matchMedia("(pointer: coarse)").matches;
      if (phone && file && navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: r.data.name });
          return;
        } catch (ex) {
          if (ex.name === "AbortError") return;
        }
      }
      downloadBlob(r.data.name, blob);
      toast("PDF saved: " + r.data.name, "success", 4000);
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
      title={d.slip.month_label}
      footer={
        <button className="btn block big" disabled={busy} onClick={pdf}>
          <Download size={18} /> Download PDF
        </button>
      }
    >
      <pre className="slip-text">{d.text}</pre>
    </Sheet>
  );
}
