import { useApi, type EfficiencyData } from "../api";
import { Card, DataTable, ErrorBox, Loading, StatTile } from "../components/ui";

export default function Efficiency() {
  const { data, isLoading, error } = useApi<EfficiencyData>("/efficiency");

  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error ?? new Error("Failed to load efficiency data")} />;

  const t = data.totals;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h2 style={{ margin: 0 }}>Efficiency & Right-Sizing</h2>
        <p className="muted" style={{ margin: "4px 0 0" }}>
          Workload resource requests compared with actual observed utilization. Recommendations provide 30% headroom above p95.
        </p>
      </div>

      <div className="tiles">
        <StatTile
          label="Est. Monthly Savings"
          value={`$${t.estimated_monthly_savings_usd.toFixed(2)}`}
          delta="Safe right-sizing potential"
          tone="good"
        />
        <StatTile
          label="CPU Allocation Efficiency"
          value={`${t.cpu_utilization_pct}%`}
          delta={`${t.p95_used_cpu_cores} cores used of ${t.requested_cpu_cores} requested`}
          tone={t.cpu_utilization_pct < 40 ? "bad" : "good"}
        />
        <StatTile
          label="Memory Allocation Efficiency"
          value={`${t.mem_utilization_pct}%`}
          delta={`${t.p95_used_mem_gb} GiB used of ${t.requested_mem_gb} GiB requested`}
          tone={t.mem_utilization_pct < 50 ? "bad" : "good"}
        />
        <StatTile
          label="Overprovisioned CPU"
          value={`${(t.requested_cpu_cores - t.p95_used_cpu_cores).toFixed(1)} cores`}
          delta="Excess capacity"
        />
      </div>

      <Card title="Workload Right-Sizing Recommendations" pad={false}>
        <DataTable
          rows={data.workloads}
          rowKey={(r) => `${r.namespace}-${r.workload}`}
          initialSort={{ key: "savings", desc: true }}
          columns={[
            {
              key: "workload",
              label: "Workload",
              sort: (r) => r.workload,
              render: (r) => (
                <div>
                  <strong>{r.workload}</strong> <span className="muted small">· {r.pods} {r.pods === 1 ? "pod" : "pods"}</span>
                  <div className="muted small">{r.namespace}</div>
                </div>
              ),
            },
            {
              key: "cpu",
              label: "CPU Request → Recommended",
              align: "r",
              sort: (r) => r.current.req_cpu_m - r.recommended.req_cpu_m,
              render: (r) => {
                const diff = r.current.req_cpu_m - r.recommended.req_cpu_m;
                return (
                  <div>
                    <div>
                      <span className="muted">{r.current.req_cpu_m}m</span> →{" "}
                      <strong style={{ color: diff > 0 ? "var(--good)" : "inherit" }}>
                        {r.recommended.req_cpu_m}m
                      </strong>
                    </div>
                    <div className="muted small">p95: {r.observed.p95_cpu_m}m · peak: {r.observed.peak_cpu_m}m</div>
                  </div>
                );
              },
            },
            {
              key: "mem",
              label: "Memory Request → Recommended",
              align: "r",
              sort: (r) => r.current.req_mem_mi - r.recommended.req_mem_mi,
              render: (r) => {
                const diff = r.current.req_mem_mi - r.recommended.req_mem_mi;
                return (
                  <div>
                    <div>
                      <span className="muted">{r.current.req_mem_mi}Mi</span> →{" "}
                      <strong style={{ color: diff > 0 ? "var(--good)" : "inherit" }}>
                        {r.recommended.req_mem_mi}Mi
                      </strong>
                    </div>
                    <div className="muted small">p95: {r.observed.p95_mem_mi}Mi · peak: {r.observed.peak_mem_mi}Mi</div>
                  </div>
                );
              },
            },
            {
              key: "savings",
              label: "Monthly Savings",
              align: "r",
              sort: (r) => r.monthly_savings_usd,
              render: (r) => (
                <span
                  style={{
                    fontWeight: 700,
                    color: r.monthly_savings_usd > 5 ? "var(--good)" : "inherit",
                  }}
                >
                  ${r.monthly_savings_usd.toFixed(2)}/mo
                </span>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
