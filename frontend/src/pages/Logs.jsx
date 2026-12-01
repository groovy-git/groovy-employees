import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { useApp } from "../store";
import { useCachedFetch } from "../lib/cached";
import { READ } from "../lib/load";
import { fmtDateTime } from "../lib/format";
import TopBar, { OldFigures, Updating } from "../components/TopBar";
import { Empty, SearchBar, SkeletonList } from "../components/ui";

export default function Logs() {
  const { toast } = useApp();
  const [q, setQ] = useState("");
  const [typed, setTyped] = useState("");
  // wait for typing to stop before asking the server, and keep the last answer on screen meanwhile
  useEffect(() => {
    const t = setTimeout(() => setQ(typed), typed ? 350 : 0);
    return () => clearTimeout(t);
  }, [typed]);
  const read = READ.logs(q);
  const fetched = useCachedFetch(read.key, read.action, read.payload, (e) => toast(e.message, "error"));
  const { data: list, loading } = fetched;
  return (
    <>
      <TopBar title="Activity log" back="more" right={loading && list ? <Updating /> : null} />
      <div className="page">
        <OldFigures q={fetched} />
        <SearchBar value={typed} onChange={setTyped} placeholder="Search a name, an action or a month" />
        {!list ? (
          <div className="mt"><SkeletonList /></div>
        ) : list.length === 0 ? (
          <Empty icon={History} title="Nothing found" />
        ) : (
          <div className="list mt">
            {list.map((l) => (
              <div key={l.id} className="list-item" style={{ cursor: "default" }}>
                <div className="grow">
                  <div className="title small">
                    <span className="badge">{l.action}</span> {l.details || l.entity}
                  </div>
                  <div className="sub">
                    {l.user_name} · {fmtDateTime(l.at)} · {l.entity.replace(/_/g, " ")}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
