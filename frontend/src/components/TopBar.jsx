import { ArrowLeft, RefreshCw } from "lucide-react";
import { fmtDateTime } from "../lib/format";
import { goBack } from "../lib/router";

// top-bar sign that a list already on screen is being refreshed: shown while updating, gone when
// done, nothing to tap
export function Updating() {
  return (
    <span className="icon-btn" role="status" aria-label="Updating" style={{ cursor: "default" }}>
      <RefreshCw size={20} className="spin" />
    </span>
  );
}

/**
 * Under the title when the fresh figures couldn't be fetched: says how old the ones on screen are, with a
 * way to try again. `q` is what useCachedFetch gave.
 */
export function OldFigures({ q }) {
  if (!q.data || q.fresh || q.loading || !q.failed) return null;
  return (
    <div className="part-month small" role="status">
      Couldn't update. This is from {fmtDateTime(new Date(q.at + 5.5 * 3600000).toISOString().slice(0, 19).replace("T", " "))}.{" "}
      <button type="button" className="link-btn" onClick={q.reload}>
        Try again
      </button>
    </div>
  );
}

export default function TopBar({ title, sub, back, right }) {
  return (
    <header className="topbar">
      {back ? (
        <button className="icon-btn" onClick={() => goBack(typeof back === "string" ? back : "home")} aria-label="Back">
          <ArrowLeft />
        </button>
      ) : (
        <img className="logo menu-logo" src="./logo.svg" alt="Groovy" />
      )}
      <div className="title-wrap">
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {right}
    </header>
  );
}
