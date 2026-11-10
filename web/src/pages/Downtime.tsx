import { useApi, useView, type DowntimeData } from "../api";
import { Card, DataTable, ErrorBox, Loading, Severity, StatTile } from "../components/ui";
import { fmtTime } from "../format";

export default function Downtime() {
  const view = useView();
  const { data, isLoading, error } = useApi<DowntimeData>("/downtime");

  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error ?? new Error("Failed to load downtime history")} />;

  const sla = data.sla;
  const isSlaBreached = sla.actual_pct < sla.target_pct;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h2 style={{ margin: 0 }}>Downtime & SLA History</h2>
        <p className="muted" style={{ margin: "4px 0 0" }}>
          Availability tracking across the trailing {data.period_days} days. Every outage mapped to its root cause and MTTR.
        </p>
      </div>

      <div className="tiles">
        <StatTile
          label="Actual Uptime"
          value={`${sla.actual_pct.toFixed(3)}%`}
          delta={`Target: ${sla.target_pct}%`}
          tone={isSlaBreached ? "bad" : "good"}
        />
        <StatTile
          label="Total Downtime"
          value={`${sla.total_outage_minutes}m`}
          delta={isSlaBreached ? "SLA Breached" : "Within error budget"}
          tone={isSlaBreached ? "bad" : "good"}
        />
        <StatTile
          label="Major Incidents"
          value={sla.incident_count}
          delta="Severity critical & major"
        />
        <StatTile
          label="Mean Time to Resolve (MTTR)"
          value={`${sla.mttr_minutes}m`}
          delta="Time from symptom to fix"
        />
      </div>

      <Card title="Service Availability Breakdown" pad={false}>
        <DataTable
          rows={data.services}
          rowKey={(r) => r.service}
          initialSort={{ key: "downtime", desc: true }}
          columns={[
            {
              key: "service",
              label: "Service",
              sort: (r) => r.service,
              render: (r) => <strong>{r.service}</strong>,
            },
            {
              key: "uptime",
              label: "Uptime %",
              align: "r",
              sort: (r) => r.uptime_pct,
              render: (r) => (
                <span
                  style={{
                    fontWeight: 600,
                    color: r.uptime_pct < 99.9 ? "var(--critical)" : "var(--good)",
                  }}
                >
                  {r.uptime_pct.toFixed(3)}%
                </span>
              ),
            },
            {
              key: "downtime",
              label: "Total Downtime",
              align: "r",
              sort: (r) => r.downtime_minutes,
              render: (r) => (
                <span style={{ fontWeight: r.downtime_minutes > 0 ? 600 : 400 }}>
                  {r.downtime_minutes} min
                </span>
              ),
            },
            {
              key: "status",
              label: "Status",
              render: (r) =>
                r.uptime_pct >= 99.9 ? (
                  <span
                    style={{
                      padding: "2px 8px",
                      borderRadius: 8,
                      fontSize: "0.75rem",
                      fontWeight: 600,
                      color: "var(--good)",
                      background: "rgba(46, 125, 50, 0.12)",
                    }}
                  >
                    Target Met
                  </span>
                ) : (
                  <span
                    style={{
                      padding: "2px 8px",
                      borderRadius: 8,
                      fontSize: "0.75rem",
                      fontWeight: 600,
                      color: "var(--critical)",
                      background: "rgba(211, 47, 47, 0.12)",
                    }}
                  >
                    Breached
                  </span>
                ),
            },
          ]}
        />
      </Card>

      <Card title="Historical Outages & Degraded Windows" pad={false}>
        <DataTable
          rows={data.outages}
          rowKey={(r) => r.id}
          href={(r) => `/incidents/${r.id}${view.keep}`}
          initialSort={{ key: "started_at", desc: true }}
          columns={[
            {
              key: "severity",
              label: "Severity",
              render: (r) => <Severity level={r.severity as any} />,
            },
            {
              key: "service",
              label: "Origin & Root Cause",
              sort: (r) => r.service,
              render: (r) => (
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong>{r.service}</strong>
                    <span className="badge">{r.root_kind}</span>
                  </div>
                  <div className="muted small" style={{ marginTop: 2 }}>
                    {r.root_summary}
                  </div>
                </div>
              ),
            },
            {
              key: "duration",
              label: "Duration",
              align: "r",
              sort: (r) => r.duration_seconds,
              render: (r) => `${Math.round(r.duration_seconds / 60)} min`,
            },
            {
              key: "started_at",
              label: "Started",
              align: "r",
              sort: (r) => r.started_at,
              render: (r) => fmtTime(r.started_at),
            },
            {
              key: "ended_at",
              label: "Resolved",
              align: "r",
              sort: (r) => r.ended_at,
              render: (r) => fmtTime(r.ended_at),
            },
          ]}
        />
      </Card>
    </div>
  );
}
