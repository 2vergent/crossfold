import { Link } from "react-router-dom";
import { useApi, useView, type MonthlySummaryData } from "../api";
import { Card, DataTable, ErrorBox, Loading, StatTile } from "../components/ui";
import { fmtMs, fmtNum, fmtPct, fmtRps } from "../format";

export default function Monthly() {
  const view = useView();
  const { data, isLoading, error } = useApi<MonthlySummaryData>("/monthly");

  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error ?? new Error("Failed to load monthly summary")} />;

  const t = data.traffic;
  const d = data.delivery;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h2 style={{ margin: 0 }}>Monthly Executive Summary</h2>
        <p className="muted" style={{ margin: "4px 0 0" }}>
          Platform performance, release cadence, and incident root cause distribution over the trailing 30 days.
        </p>
      </div>

      <div className="tiles">
        <StatTile
          label="Total Monthly Requests"
          value={fmtNum(t.total_requests)}
          delta={`${fmtRps(t.avg_rps)} avg load`}
        />
        <StatTile
          label="Aggregate Error Rate"
          value={fmtPct(t.error_rate)}
          delta={`${fmtNum(t.total_failed)} failed requests`}
          tone={t.error_rate > 0.01 ? "bad" : "good"}
        />
        <StatTile
          label="Overall p95 Latency"
          value={fmtMs(t.p95)}
          delta="Across all workloads"
        />
        <StatTile
          label="Deployment Success Rate"
          value={`${d.success_rate}%`}
          delta={`${d.clean_deploys}/${d.total_deploys} clean deploys`}
          tone={d.success_rate >= 90 ? "good" : "bad"}
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: 16 }}>
        <Card title="Incident Root Causes (30 Days)" pad={false}>
          <DataTable
            rows={data.root_causes}
            rowKey={(r) => r.kind}
            initialSort={{ key: "count", desc: true }}
            empty="No incidents recorded during this month."
            columns={[
              {
                key: "kind",
                label: "Root Cause Category",
                sort: (r) => r.kind,
                render: (r) => (
                  <div>
                    <span className="badge" style={{ textTransform: "capitalize", fontWeight: 600 }}>
                      {r.kind.replace("_", " ")}
                    </span>
                  </div>
                ),
              },
              {
                key: "count",
                label: "Incidents",
                align: "r",
                sort: (r) => r.count,
                render: (r) => <strong>{r.count}</strong>,
              },
              {
                key: "avg_duration",
                label: "Avg Duration",
                align: "r",
                sort: (r) => r.avg_duration_minutes,
                render: (r) => `${r.avg_duration_minutes} min`,
              },
            ]}
          />
        </Card>

        <Card title="Delivery Health" pad={false}>
          <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="muted">Total Rollouts Shipped</span>
              <strong>{d.total_deploys}</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="muted">Clean Releases (No Regression)</span>
              <span style={{ color: "var(--good)", fontWeight: 600 }}>{d.clean_deploys}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="muted">Regressions Detected & Caught</span>
              <span style={{ color: "var(--critical)", fontWeight: 600 }}>{d.regressions}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="muted">Reverted / Rollback Deployments</span>
              <span style={{ color: "var(--warning)", fontWeight: 600 }}>{d.rollbacks}</span>
            </div>
            <div style={{ marginTop: 8, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
              <Link to={`/releases${view.keep}`} className="link" style={{ fontSize: "0.85rem", fontWeight: 600 }}>
                View all deployments and release baselines →
              </Link>
            </div>
          </div>
        </Card>
      </div>

      <Card title="Top 5 Slowest Endpoints (Trailing Month)" pad={false}>
        <DataTable
          rows={data.slowest_routes}
          rowKey={(r) => `${r.service}-${r.route}`}
          initialSort={{ key: "p95", desc: true }}
          columns={[
            {
              key: "service",
              label: "Service",
              sort: (r) => r.service,
              render: (r) => <strong>{r.service}</strong>,
            },
            {
              key: "route",
              label: "Route",
              render: (r) => <code>{r.route}</code>,
            },
            {
              key: "requests",
              label: "Requests",
              align: "r",
              sort: (r) => r.requests,
              render: (r) => fmtNum(r.requests),
            },
            {
              key: "p95",
              label: "p95 Latency",
              align: "r",
              sort: (r) => r.p95,
              render: (r) => <span style={{ fontWeight: 600, color: "var(--critical)" }}>{fmtMs(r.p95)}</span>,
            },
          ]}
        />
      </Card>
    </div>
  );
}
