import { Link } from "react-router-dom";
import { useApi, useView, type Change, type ViewWindow } from "../api";
import { Card, Empty, ErrorBox, KindIcon, Loading } from "../components/ui";
import { fmtWhen } from "../format";

const KIND_LABEL: Record<string, string> = { deploy: "Deploy", flag: "Feature flag", config: "Config", warning: "Warning" };

export function ChangeList({ changes }: { changes: Change[] }) {
  const view = useView();
  if (!changes.length) return <Empty>No deploys, changes or warnings in this window.</Empty>;
  return (
    <div className="list">
      {changes.map((c, i) => (
        <div key={`${c.ts}${c.target}${i}`} className="list-item">
          <KindIcon kind={c.kind} />
          <div style={{ minWidth: 0 }}>
            <div>
              {c.kind === "warning" ? (
                <span className="title">{c.target}</span>
              ) : (
                <Link className="title" to={`/services/${c.target}${view.keep}`}>{c.target}</Link>
              )}{" "}
              <span className="secondary">{c.summary}</span>
            </div>
            <div className="meta">
              {fmtWhen(c.ts)} · {KIND_LABEL[c.kind] ?? c.kind}
              {c.detail && c.kind !== "deploy" ? ` · ${c.detail}` : ""}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Changes() {
  const q = useApi<{ window: ViewWindow; changes: Change[] }>("/changes");
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={300} />;
  const counts = q.data.changes.reduce<Record<string, number>>((a, c) => ({ ...a, [c.kind]: (a[c.kind] ?? 0) + 1 }), {});
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Changes</h1>
          <div className="sub">
            Rollouts detected from the cluster, recorded config and flag changes, and Kubernetes warnings.{" "}
            {Object.entries(counts).map(([k, n]) => `${n} ${(KIND_LABEL[k] ?? k).toLowerCase()}${n > 1 ? "s" : ""}`).join(" · ")}
          </div>
        </div>
      </div>
      <Card>
        <ChangeList changes={q.data.changes} />
      </Card>
    </>
  );
}
