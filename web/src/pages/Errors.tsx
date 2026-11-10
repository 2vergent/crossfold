import { useApi, type AppErrorItem, type ViewWindow } from "../api";
import { Card, DataTable, ErrorBox, Loading, StatTile } from "../components/ui";
import { fmtNum, fmtWhen } from "../format";

export function ErrorsTable({ rows }: { rows: AppErrorItem[] }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => `${r.fingerprint}-${r.service}`}
      initialSort={{ key: "events", desc: true }}
      columns={[
        {
          key: "title",
          label: "Error / Exception",
          sort: (r) => r.title,
          render: (r) => (
            <div>
              <strong style={{ color: "var(--bad)" }}>{r.title}</strong>
              <div className="muted small" style={{ fontFamily: "monospace" }}>
                {r.fingerprint}
              </div>
            </div>
          ),
        },
        {
          key: "service",
          label: "Service",
          sort: (r) => r.service,
          render: (r) => (
            <div>
              <strong>{r.service}</strong>
              <span className="muted small"> · {r.release}</span>
              <div className="muted small">{r.route}</div>
            </div>
          ),
        },
        {
          key: "events",
          label: "Events",
          align: "r",
          render: (r) => <strong>{fmtNum(r.events)}</strong>,
          sort: (r) => r.events,
        },
        {
          key: "users",
          label: "Users",
          align: "r",
          render: (r) => fmtNum(r.users),
          sort: (r) => r.users,
        },
        {
          key: "features",
          label: "Impacted Features",
          render: (r) => (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, maxWidth: 260 }}>
              {r.impacted_features.map((feat) => (
                <span key={feat} className="chip small" style={{ background: "rgba(211, 47, 47, 0.12)", color: "var(--bad)" }}>
                  {feat}
                </span>
              ))}
            </div>
          ),
        },
        {
          key: "last_seen",
          label: "Last Seen",
          align: "r",
          render: (r) => fmtWhen(r.last_seen),
          sort: (r) => r.last_seen,
        },
      ]}
    />
  );
}

export default function Errors() {
  const q = useApi<{ window: ViewWindow; errors: AppErrorItem[] }>("/errors");

  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={400} />;

  const errors = q.data.errors;
  const totalEvents = errors.reduce((acc, e) => acc + e.events, 0);
  const totalUsers = errors.reduce((acc, e) => acc + e.users, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Application Errors</h1>
          <div className="sub">
            Error clusters grouped by fingerprint, service, and mapped to impacted user-facing features.
          </div>
        </div>
      </div>

      <div className="tiles" style={{ marginBottom: 20 }}>
        <StatTile label="Total Errors" value={fmtNum(totalEvents)} tone={totalEvents > 0 ? "bad" : undefined} />
        <StatTile label="Users Impacted" value={fmtNum(totalUsers)} tone={totalUsers > 0 ? "bad" : undefined} />
        <StatTile label="Unique Fingerprints" value={fmtNum(errors.length)} />
      </div>

      <Card pad={false}>
        <ErrorsTable rows={errors} />
      </Card>
    </>
  );
}
