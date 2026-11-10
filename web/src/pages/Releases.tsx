import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  useApi,
  useView,
  type DeployItem,
  type DeploySummary,
  type ReleaseDetailData,
  type ViewWindow,
} from "../api";
import { COLORS, pick, timesOf } from "../charts";
import { TimeSeries } from "../components/TimeSeries";
import { Card, DataTable, ErrorBox, Loading, StatTile } from "../components/ui";
import { fmtMs, fmtNum, fmtPct, fmtRps, fmtTime } from "../format";

function AssessmentBadge({ status }: { status: "clean" | "regression" | "insufficient_data" }) {
  if (status === "regression") {
    return (
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          padding: "3px 9px",
          borderRadius: 12,
          fontSize: "0.78rem",
          fontWeight: 700,
          color: "var(--critical)",
          background: "rgba(211, 47, 47, 0.14)",
          textTransform: "uppercase",
          letterSpacing: "0.04em",
        }}
      >
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--critical)" }} />
        Regression
      </span>
    );
  }
  if (status === "clean") {
    return (
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          padding: "3px 9px",
          borderRadius: 12,
          fontSize: "0.78rem",
          fontWeight: 600,
          color: "var(--good)",
          background: "rgba(46, 125, 50, 0.12)",
        }}
      >
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--good)" }} />
        Clean
      </span>
    );
  }
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 9px",
        borderRadius: 12,
        fontSize: "0.78rem",
        fontWeight: 500,
        color: "var(--muted)",
        background: "rgba(128, 128, 128, 0.12)",
      }}
    >
      Low Traffic
    </span>
  );
}

function LifecyclePill({ status }: { status: "active" | "replaced" | "reverted" }) {
  const styles =
    status === "active"
      ? { color: "var(--series-1)", bg: "rgba(25, 118, 210, 0.12)" }
      : status === "reverted"
      ? { color: "var(--warning)", bg: "rgba(237, 108, 2, 0.14)" }
      : { color: "var(--muted)", bg: "rgba(128, 128, 128, 0.10)" };

  return (
    <span
      style={{
        padding: "2px 8px",
        borderRadius: 8,
        fontSize: "0.75rem",
        fontWeight: 600,
        color: styles.color,
        background: styles.bg,
        textTransform: "capitalize",
      }}
    >
      {status}
    </span>
  );
}

export function ReleasesTable({ releases }: { releases: DeployItem[] }) {
  const view = useView();

  return (
    <DataTable
      rows={releases}
      rowKey={(r) => `${r.service}-${r.release}`}
      href={(r) => `/releases/${encodeURIComponent(r.service)}/${encodeURIComponent(r.release)}${view.keep}`}
      initialSort={{ key: "deployed_at", desc: true }}
      columns={[
        {
          key: "status_assessment",
          label: "Assessment",
          sort: (r) => (r.assessment.status === "regression" ? 0 : r.status === "reverted" ? 1 : 2),
          render: (r) => <AssessmentBadge status={r.assessment.status} />,
        },
        {
          key: "service",
          label: "Service & Release",
          sort: (r) => r.service,
          render: (r) => (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong>{r.service}</strong>
                <code style={{ fontSize: "0.82rem", background: "var(--bg-subtle)", padding: "1px 5px", borderRadius: 4 }}>
                  {r.release}
                </code>
                <LifecyclePill status={r.status} />
              </div>
              <div className="muted small" style={{ marginTop: 2 }}>
                {r.git.title}
              </div>
            </div>
          ),
        },
        {
          key: "git",
          label: "PR & Commit",
          render: (r) => (
            <div>
              <span style={{ fontWeight: 600, color: "var(--series-1)" }}>#{r.git.pr}</span>{" "}
              <code style={{ fontSize: "0.78rem" }}>{r.git.commit}</code>
              <div className="muted small">by {r.git.author}</div>
            </div>
          ),
        },
        {
          key: "p95",
          label: "p95 Latency",
          align: "r",
          sort: (r) => r.assessment.p95_factor,
          render: (r) => {
            const fac = r.assessment.p95_factor;
            const regressed = fac >= 1.7;
            return (
              <div>
                <span style={{ fontWeight: regressed ? 700 : 500, color: regressed ? "var(--critical)" : "inherit" }}>
                  {fmtMs(r.assessment.release_p95)}
                </span>{" "}
                <span className="muted small">({fmtMs(r.assessment.baseline_p95)} base)</span>
                {regressed && (
                  <div style={{ fontSize: "0.74rem", fontWeight: 700, color: "var(--critical)" }}>
                    +{Math.round((fac - 1) * 100)}% ({fac}x)
                  </div>
                )}
              </div>
            );
          },
        },
        {
          key: "error_rate",
          label: "Error Rate",
          align: "r",
          sort: (r) => r.assessment.error_factor,
          render: (r) => {
            const fac = r.assessment.error_factor;
            const regressed = fac >= 3.0 && r.assessment.release_error_rate >= 0.015;
            return (
              <div>
                <span style={{ fontWeight: regressed ? 700 : 500, color: regressed ? "var(--critical)" : "inherit" }}>
                  {fmtPct(r.assessment.release_error_rate)}
                </span>{" "}
                <span className="muted small">({fmtPct(r.assessment.baseline_error_rate)})</span>
                {regressed && (
                  <div style={{ fontSize: "0.74rem", fontWeight: 700, color: "var(--critical)" }}>
                    {fac}x baseline
                  </div>
                )}
              </div>
            );
          },
        },
        {
          key: "deployed_at",
          label: "Deployed",
          align: "r",
          sort: (r) => r.deployed_at,
          render: (r) => (
            <div>
              <div>{fmtTime(r.deployed_at)}</div>
              <div className="muted small">{Math.round(r.duration_seconds / 60)} min duration</div>
            </div>
          ),
        },
      ]}
    />
  );
}

function ReleaseDetail({ service, release }: { service: string; release: string }) {
  const view = useView();
  const { data, isLoading, error } = useApi<ReleaseDetailData>(
    `/releases/${encodeURIComponent(service)}/${encodeURIComponent(release)}`
  );

  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error ?? new Error("Release not found")} />;

  const d = data.deploy;
  const isRegression = d.assessment.status === "regression";

  // Build chart times & points
  const points = data.series.map((s) => ({
    t: s.t,
    rps: s.requests / 60,
    p95: s.p95,
    error_rate: s.failed / Math.max(1, s.requests),
  }));
  const chartTimes = timesOf(points);
  const chartStart = chartTimes[0] ?? d.deployed_at;
  const chartEnd = chartTimes[chartTimes.length - 1] ?? (d.finished_at || d.deployed_at + 3600);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <Link to={`/releases${view.keep}`} className="muted small" style={{ textDecoration: "none" }}>
          ← Back to Releases
        </Link>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 8, flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <h2 style={{ margin: 0 }}>{service}</h2>
              <code style={{ fontSize: "1.1rem", background: "var(--bg-subtle)", padding: "2px 8px", borderRadius: 6 }}>
                {release}
              </code>
              <AssessmentBadge status={d.assessment.status} />
              <LifecyclePill status={d.status} />
            </div>
            <p className="muted" style={{ margin: "6px 0 0" }}>
              PR #{d.git.pr}: {d.git.title} · committed by {d.git.author} on branch {d.git.branch} ({d.git.commit})
            </p>
          </div>
          <div className="muted small" style={{ textAlign: "right" }}>
            <div>Deployed: {fmtTime(d.deployed_at)}</div>
            {d.finished_at && <div>Ended: {fmtTime(d.finished_at)}</div>}
          </div>
        </div>
      </div>

      {isRegression && (
        <div className="card" style={{ borderLeft: "4px solid var(--critical)", background: "rgba(211, 47, 47, 0.05)" }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
            <span style={{ fontSize: "1.4rem" }}>⚠️</span>
            <div>
              <strong style={{ color: "var(--critical)", fontSize: "1.05rem" }}>Performance Regression Detected</strong>
              <div style={{ marginTop: 4, lineHeight: 1.5 }}>{d.assessment.summary}</div>
              {d.incident && (
                <div style={{ marginTop: 8 }}>
                  <Link
                    to={`/incidents/${d.incident.id}${view.keep}`}
                    style={{ fontWeight: 600, color: "var(--critical)", textDecoration: "underline" }}
                  >
                    View Correlated Incident ({d.incident.id}) →
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="tiles">
        <StatTile
          label="Release p95"
          value={fmtMs(d.assessment.release_p95)}
          delta={`Baseline: ${fmtMs(d.assessment.baseline_p95)} (${d.assessment.p95_factor}x)`}
          tone={isRegression ? "bad" : "good"}
        />
        <StatTile
          label="Release Error Rate"
          value={fmtPct(d.assessment.release_error_rate)}
          delta={`Baseline: ${fmtPct(d.assessment.baseline_error_rate)} (${d.assessment.error_factor}x)`}
          tone={isRegression ? "bad" : "good"}
        />
        <StatTile label="Requests Handled" value={fmtNum(d.assessment.release_requests)} delta="Sampled telemetry" />
        <StatTile
          label="Regression Risk Score"
          value={`${Math.round(d.assessment.score * 100)}%`}
          delta={d.assessment.status === "clean" ? "Normal performance" : "Significantly elevated"}
          tone={isRegression ? "bad" : undefined}
        />
      </div>

      {points.length > 0 && (
        <Card title="Traffic & Latency During Rollout">
          <TimeSeries
            times={chartTimes}
            start={chartStart}
            end={chartEnd}
            step={60}
            format={fmtRps}
            series={[
              {
                key: "rps",
                label: "Requests/sec",
                color: COLORS[0],
                values: pick(points, chartTimes, (p) => p.rps),
              },
            ]}
          />
        </Card>
      )}

      <Card title="Route Breakdown Under This Release" pad={false}>
        <DataTable
          rows={data.routes}
          rowKey={(r) => `${r.method}-${r.route}`}
          columns={[
            {
              key: "route",
              label: "Route",
              render: (r) => (
                <div>
                  <span style={{ fontWeight: 600, color: "var(--series-1)", fontSize: "0.82rem", marginRight: 6 }}>
                    {r.method}
                  </span>
                  <code>{r.route}</code>
                </div>
              ),
            },
            {
              key: "requests",
              label: "Requests",
              align: "r",
              render: (r) => fmtNum(r.requests),
            },
            {
              key: "failed",
              label: "Errors",
              align: "r",
              render: (r) => (
                <span style={{ color: r.failed > 0 ? "var(--critical)" : "inherit", fontWeight: r.failed > 0 ? 600 : 400 }}>
                  {fmtNum(r.failed)}
                </span>
              ),
            },
            {
              key: "error_rate",
              label: "Error Rate",
              align: "r",
              render: (r) => fmtPct(r.error_rate),
            },
            {
              key: "p95",
              label: "p95 Latency",
              align: "r",
              render: (r) => fmtMs(r.p95),
            },
          ]}
        />
      </Card>
    </div>
  );
}

export function ReleasesPage() {
  const { service, release } = useParams<{ service?: string; release?: string }>();
  const [filterService, setFilterService] = useState("");
  const [filterStatus, setFilterStatus] = useState<string>("all");

  const { data, isLoading, error } = useApi<{
    window: ViewWindow;
    summary: DeploySummary;
    releases: DeployItem[];
  }>("/releases");

  if (service && release) {
    return <ReleaseDetail service={service} release={release} />;
  }

  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error ?? new Error("Failed to load releases")} />;

  const filtered = data.releases.filter((r) => {
    if (filterService && !r.service.toLowerCase().includes(filterService.toLowerCase())) {
      return false;
    }
    if (filterStatus === "regression" && r.assessment.status !== "regression") {
      return false;
    }
    if (filterStatus === "clean" && r.assessment.status !== "clean") {
      return false;
    }
    if (filterStatus === "reverted" && r.status !== "reverted") {
      return false;
    }
    return true;
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h2 style={{ margin: 0 }}>Release Delivery</h2>
        <p className="muted" style={{ margin: "4px 0 0" }}>
          Deploys detected automatically from pod image updates, assessed against baseline performance.
        </p>
      </div>

      <div className="tiles">
        <StatTile label="Total Deploys" value={fmtNum(data.summary.total)} delta="Across watched cluster" />
        <StatTile
          label="Clean Releases"
          value={fmtNum(data.summary.clean)}
          delta="No performance degradation"
          tone="good"
        />
        <StatTile
          label="Regressions Flagged"
          value={fmtNum(data.summary.regressions)}
          delta="p95 or error spike detected"
          tone={data.summary.regressions > 0 ? "bad" : undefined}
        />
        <StatTile
          label="Rollbacks / Reverted"
          value={fmtNum(data.summary.reverted)}
          delta="Superseded by fix or rollback"
        />
      </div>

      <Card>
        <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="text"
            placeholder="Filter by service..."
            value={filterService}
            onChange={(e) => setFilterService(e.target.value)}
            style={{
              padding: "6px 12px",
              borderRadius: 6,
              border: "1px solid var(--border)",
              background: "var(--bg)",
              color: "inherit",
              fontSize: "0.85rem",
              minWidth: 200,
            }}
          />
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <span className="muted small">Status:</span>
            {(["all", "regression", "clean", "reverted"] as const).map((st) => (
              <button
                key={st}
                onClick={() => setFilterStatus(st)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  border: filterStatus === st ? "1px solid var(--accent)" : "1px solid var(--border)",
                  background: filterStatus === st ? "var(--accent)" : "var(--bg)",
                  color: filterStatus === st ? "#fff" : "inherit",
                  fontSize: "0.8rem",
                  cursor: "pointer",
                  textTransform: "capitalize",
                }}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <ReleasesTable releases={filtered} />
      </Card>
    </div>
  );
}
