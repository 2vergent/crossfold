import { Link, useParams } from "react-router-dom";
import { useApi, useView, type FeatureDetailData, type FeatureItem, type ViewWindow } from "../api";
import { COLORS, pick } from "../charts";
import { TimeSeries } from "../components/TimeSeries";
import { Card, DataTable, ErrorBox, Loading, StatTile } from "../components/ui";
import { fmtMs, fmtNum, fmtPct, fmtRps } from "../format";

export function StatusBadge({ status }: { status: "healthy" | "degraded" | "down" }) {
  const color = status === "healthy" ? "var(--good)" : status === "degraded" ? "var(--warn)" : "var(--bad)";
  const bg = status === "healthy" ? "rgba(46, 125, 50, 0.12)" : status === "degraded" ? "rgba(237, 108, 2, 0.12)" : "rgba(211, 47, 47, 0.12)";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "2px 8px",
        borderRadius: 12,
        fontSize: "0.78rem",
        fontWeight: 600,
        color,
        background: bg,
        textTransform: "capitalize",
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: "50%", background: color }} />
      {status}
    </span>
  );
}

export function FeaturesTable({ rows }: { rows: FeatureItem[] }) {
  const view = useView();
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.name}
      href={(r) => `/features/${encodeURIComponent(r.name)}${view.keep}`}
      initialSort={{ key: "status", desc: false }}
      columns={[
        {
          key: "status",
          label: "Health",
          render: (r) => <StatusBadge status={r.status} />,
          sort: (r) => (r.status === "down" ? 0 : r.status === "degraded" ? 1 : 2),
        },
        {
          key: "name",
          label: "Feature",
          sort: (r) => r.display_name,
          render: (r) => (
            <div>
              <strong>{r.display_name}</strong>{" "}
              <span className="muted small">· {r.team}</span>
              <div className="muted small" style={{ maxWidth: 380 }}>{r.description}</div>
            </div>
          ),
        },
        {
          key: "rps",
          label: "Traffic",
          align: "r",
          render: (r) => fmtRps(r.now.rps),
          sort: (r) => r.now.rps ?? 0,
        },
        {
          key: "err",
          label: "Error Rate",
          align: "r",
          render: (r) => (
            <span style={{ color: (r.now.error_rate ?? 0) > 0.01 ? "var(--bad)" : "inherit" }}>
              {fmtPct(r.now.error_rate)}
            </span>
          ),
          sort: (r) => r.now.error_rate ?? 0,
        },
        {
          key: "p95",
          label: "p95",
          align: "r",
          render: (r) => (
            <span>
              {fmtMs(r.now.p95)}
              {r.yesterday.p95 && r.now.p95 && r.now.p95 > r.yesterday.p95 * 1.5 ? (
                <span className="small" style={{ color: "var(--warn)", marginLeft: 6 }}>
                  (+{Math.round((r.now.p95 / r.yesterday.p95 - 1) * 100)}%)
                </span>
              ) : null}
            </span>
          ),
          sort: (r) => r.now.p95 ?? 0,
        },
        {
          key: "deps",
          label: "Downstream Dependencies",
          render: (r) => (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, maxWidth: 300 }}>
              {r.downstream_services.map((svc) => (
                <span
                  key={svc}
                  className="chip small"
                  style={{
                    background: r.incidents.some((inc) => inc.origin === svc || inc.affected_services.includes(svc))
                      ? "rgba(211, 47, 47, 0.15)"
                      : undefined,
                    color: r.incidents.some((inc) => inc.origin === svc || inc.affected_services.includes(svc))
                      ? "var(--bad)"
                      : undefined,
                  }}
                >
                  {svc}
                </span>
              ))}
            </div>
          ),
        },
      ]}
    />
  );
}

export function FeatureDetail() {
  const { name } = useParams();
  const view = useView();
  const q = useApi<{ window: ViewWindow; feature: FeatureDetailData }>(`/features/${encodeURIComponent(name ?? "")}`);

  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={400} />;

  const f = q.data.feature;
  const times = f.series.map((s) => s.t);
  const chart = {
    times,
    start: q.data.window.start,
    end: q.data.window.at,
    step: q.data.window.step,
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs">
            <Link to={`/features${view.keep}`}>Features</Link> / {f.display_name}
          </div>
          <h1>{f.display_name}</h1>
          <div className="sub">{f.description} · Owned by team {f.team}</div>
        </div>
      </div>

      {f.series.length > 0 && (
        <>
          <div className="grid cols-2" style={{ marginBottom: 20 }}>
            <Card title="Traffic (req/s)">
              <TimeSeries
                {...chart}
                area
                format={fmtRps}
                series={[{ key: "rps", label: "Requests", color: COLORS[0], values: pick(f.series, times, (p) => p.rps) }]}
              />
            </Card>
            <Card title="Error Rate">
              <TimeSeries
                {...chart}
                format={fmtPct}
                series={[{ key: "err", label: "Failed", color: COLORS[1], values: pick(f.series, times, (p) => p.error_rate) }]}
              />
            </Card>
          </div>
          <div style={{ marginBottom: 20 }}>
            <Card title="p95 Latency">
              <TimeSeries
                {...chart}
                format={fmtMs}
                series={[{ key: "p95", label: "p95", color: COLORS[2], values: pick(f.series, times, (p) => p.p95) }]}
              />
            </Card>
          </div>
        </>
      )}

      <div className="grid cols-2">
        <Card title="Sub-features">
          <table className="table">
            <thead>
              <tr>
                <th>Sub-feature</th>
                <th style={{ textAlign: "right" }}>Traffic</th>
                <th style={{ textAlign: "right" }}>Errors</th>
                <th style={{ textAlign: "right" }}>p95</th>
              </tr>
            </thead>
            <tbody>
              {f.sub_features.map((sub) => (
                <tr key={sub.name}>
                  <td><strong>{sub.name}</strong></td>
                  <td style={{ textAlign: "right" }}>{fmtRps(sub.rps)}</td>
                  <td style={{ textAlign: "right" }}>{fmtPct(sub.error_rate)}</td>
                  <td style={{ textAlign: "right" }}>{fmtMs(sub.p95)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title="Mapped Entry Routes & Service Dependencies">
          <div style={{ marginBottom: 12 }}>
            <span className="muted small">Entry Routes:</span>
            <ul style={{ margin: "6px 0", paddingLeft: 20 }}>
              {f.routes.map((r) => (
                <li key={`${r.service}-${r.route}`} className="small">
                  <code>{r.service} {r.route}</code> → <span className="muted">{r.sub_feature}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <span className="muted small">Downstream Call Graph:</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
              {f.downstream_services.map((svc) => (
                <Link key={svc} to={`/services/${svc}${view.keep}`} className="chip">
                  {svc}
                </Link>
              ))}
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}

export default function Features() {
  const { name } = useParams();
  if (name) return <FeatureDetail />;

  const q = useApi<{ window: ViewWindow; features: FeatureItem[] }>("/features");
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={400} />;

  const features = q.data.features;
  const healthy = features.filter((f) => f.status === "healthy").length;
  const degraded = features.filter((f) => f.status === "degraded").length;
  const down = features.filter((f) => f.status === "down").length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Feature Health</h1>
          <div className="sub">
            Product surfaces mapped across Kubernetes services, distributed traces, and downstream dependencies.
          </div>
        </div>
      </div>

      <div className="tiles" style={{ marginBottom: 20 }}>
        <StatTile label="Total Features" value={fmtNum(features.length)} />
        <StatTile label="Healthy" value={fmtNum(healthy)} tone={healthy === features.length ? "good" : undefined} />
        <StatTile label="Degraded" value={fmtNum(degraded)} tone={degraded > 0 ? "bad" : undefined} />
        <StatTile label="Down / Critical" value={fmtNum(down)} tone={down > 0 ? "bad" : undefined} />
      </div>

      <Card pad={false}>
        <FeaturesTable rows={features} />
      </Card>
    </>
  );
}
