import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function getJSON<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, typeof body.detail === "string" ? body.detail : res.statusText);
  }
  return res.json() as Promise<T>;
}

export const RANGES: { label: string; seconds: number }[] = [
  { label: "1h", seconds: 3600 },
  { label: "6h", seconds: 6 * 3600 },
  { label: "24h", seconds: 86400 },
  { label: "3d", seconds: 3 * 86400 },
];

/** The time window and cluster every page reads, kept in the URL so views are shareable. */
export function useView() {
  const [params, setParams] = useSearchParams();
  const cluster = params.get("cluster") ?? undefined;
  const range = Number(params.get("range") ?? 3600);
  const atRaw = params.get("at");
  const at = atRaw ? Number(atRaw) : undefined;

  const set = useCallback(
    (patch: { cluster?: string | null; range?: number | null; at?: number | null }) => {
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v === undefined) continue;
          if (v === null) next.delete(k);
          else next.set(k, String(v));
        }
        return next;
      });
    },
    [setParams],
  );

  /** Query string carrying the view, for links that should keep the same window. */
  const keep = useMemo(() => {
    const q = new URLSearchParams();
    if (cluster) q.set("cluster", cluster);
    if (params.get("range")) q.set("range", String(range));
    if (at) q.set("at", String(at));
    const s = q.toString();
    return s ? `?${s}` : "";
  }, [cluster, range, at, params]);

  return { cluster, range, at, live: at === undefined, set, keep };
}

/** Fetch an API path scoped to the current view; refreshes every 30 s while live. */
export function useApi<T>(path: string | null, extra: Record<string, string | number | undefined> = {}) {
  const view = useView();
  const q = new URLSearchParams();
  if (view.cluster) q.set("cluster", view.cluster);
  q.set("range", String(view.range));
  if (view.at) q.set("at", String(view.at));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) q.set(k, String(v));
  const url = path ? `/api${path}?${q}` : null;
  return useQuery({
    queryKey: [url],
    queryFn: () => getJSON<T>(url!),
    enabled: url !== null,
    refetchInterval: view.live ? 30_000 : false,
    placeholderData: keepPreviousData,
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
  });
}

export interface Meta {
  clusters: { name: string; environment: string }[];
  now: number;
  data: { first: number | null; last: number | null };
}

export function useMeta() {
  return useQuery({ queryKey: ["meta"], queryFn: () => getJSON<Meta>("/api/meta"), refetchInterval: 60_000 });
}

export interface ViewWindow {
  cluster: string;
  at: number;
  start: number;
  step: number;
  travelling: boolean;
}

export interface Point {
  t: number;
  rps: number | null;
  error_rate: number | null;
  p50?: number | null;
  p95: number | null;
  p99?: number | null;
}

export interface Incident {
  id: string;
  started_at: number;
  ended_at: number | null;
  last_symptom_at: number;
  status: "open" | "resolved";
  severity: "critical" | "major" | "minor";
  signal: string;
  origin_kind: "service" | "node";
  origin: string;
  affected_services: string[];
  affected_routes: string[];
  root_kind: string;
  root_summary: string;
}

export interface Evidence {
  kind: string;
  score: number;
  summary: string;
  at: number;
  detail: Record<string, unknown>;
}

export interface Symptom {
  service: string;
  route: string;
  signals: string[];
  start: number;
  end: number;
  minutes: number;
  peak_error_rate: number;
  peak_p95_ms: number;
  base_p95_ms: number;
  failed: number;
  requests: number;
}

export interface Change {
  ts: number;
  kind: string;
  target: string;
  summary: string;
  detail: string;
}

export interface ServiceRow {
  service: string;
  namespace: string;
  kind: string;
  desired: number;
  ready: number;
  restarts: number;
  ooms: number;
  rps: number | null;
  error_rate: number | null;
  p95: number | null;
  spark: (number | null)[];
}

export interface RouteRow {
  service?: string;
  route: string;
  method: string;
  kind: string;
  entry: boolean;
  rps: number | null;
  error_rate: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  users: number;
}

export interface PodRow {
  namespace: string;
  pod: string;
  workload: string;
  owner_kind: string;
  node: string;
  image: string;
  created_at: number;
  req_cpu_m: number;
  lim_cpu_m: number;
  req_mem_mi: number;
  lim_mem_mi: number;
  ready: boolean;
  last_restart_reason: string;
  last_restart_at: number;
  cpu_m: number | null;
  mem_mi: number | null;
  restarts: number | null;
}

export interface NodeRow {
  node: string;
  pool: string;
  instance_type: string;
  ready: number;
  mem_pressure: number;
  cpu_alloc_m: number;
  mem_alloc_mi: number;
  pods_alloc: number;
  kubelet_version: string;
  cpu_m: number | null;
  cpu_pct: number | null;
  mem_mi: number | null;
  mem_pct: number | null;
  pods: number;
  req_cpu_m?: number;
  req_mem_mi?: number;
}

export interface UsagePoint {
  t: number;
  cpu_m: number;
  cpu_max_m: number;
  mem_mi: number;
  mem_max_mi: number;
}

export interface K8sEvent {
  ts: number;
  kind: string;
  name: string;
  reason: string;
  type: string;
  message: string;
  count: number;
}

export interface FeatureSubMeta {
  feature: string;
  name: string;
  display_name: string;
  description: string;
}

export interface FeatureItem {
  name: string;
  display_name: string;
  description: string;
  team: string;
  status: "healthy" | "degraded" | "down";
  sub_features: FeatureSubMeta[];
  downstream_services: string[];
  incidents: {
    id: string;
    severity: string;
    origin: string;
    origin_kind: string;
    affected_services: string[];
    root_kind: string;
    root_summary: string;
  }[];
  now: {
    rps: number | null;
    error_rate: number | null;
    p95: number | null;
  };
  yesterday: {
    rps: number | null;
    error_rate: number | null;
    p95: number | null;
  };
}

export interface FeatureDetailData {
  name: string;
  display_name: string;
  description: string;
  team: string;
  downstream_services: string[];
  sub_features: {
    name: string;
    rps: number | null;
    error_rate: number | null;
    p95: number | null;
  }[];
  routes: {
    service: string;
    method: string;
    route: string;
    sub_feature: string;
  }[];
  series: {
    t: number;
    rps: number | null;
    error_rate: number | null;
    p95: number | null;
  }[];
}

export interface AppErrorItem {
  fingerprint: string;
  title: string;
  level: string;
  service: string;
  release: string;
  route: string;
  events: number;
  users: number;
  first_seen: number;
  last_seen: number;
  impacted_features: string[];
}

export interface DeploySummary {
  total: number;
  regressions: number;
  reverted: number;
  clean: number;
}

export interface DeployItem {
  cluster: string;
  service: string;
  release: string;
  image: string;
  deployed_at: number;
  finished_at: number | null;
  duration_seconds: number;
  replaced_release: string | null;
  reverted_at: number | null;
  status: "active" | "replaced" | "reverted";
  git: {
    commit: string;
    pr: number;
    branch: string;
    author: string;
    title: string;
  };
  assessment: {
    status: "clean" | "regression" | "insufficient_data";
    score: number;
    baseline_requests: number;
    baseline_error_rate: number;
    baseline_p95: number;
    release_requests: number;
    release_error_rate: number;
    release_p95: number;
    error_factor: number;
    p95_factor: number;
    summary: string;
    reasons: string[];
  };
  incident_id: string | null;
}

export interface ReleaseDetailData {
  window: ViewWindow;
  deploy: DeployItem & {
    incident?: {
      id: string;
      severity: string;
      status: string;
      root_summary: string;
      evidence: unknown[];
    } | null;
  };
  routes: {
    route: string;
    method: string;
    requests: number;
    failed: number;
    error_rate: number;
    p95: number;
  }[];
  series: {
    t: number;
    requests: number;
    failed: number;
    p95: number;
  }[];
}

export interface DowntimeData {
  window: ViewWindow;
  period_days: number;
  sla: {
    target_pct: number;
    actual_pct: number;
    total_outage_minutes: number;
    incident_count: number;
    mttr_minutes: number;
  };
  services: {
    service: string;
    downtime_minutes: number;
    uptime_pct: number;
  }[];
  outages: {
    id: string;
    service: string;
    severity: string;
    status: string;
    root_kind: string;
    root_summary: string;
    started_at: number;
    ended_at: number;
    duration_seconds: number;
    affected_services: string[];
    affected_routes: string[];
  }[];
}

export interface MonthlySummaryData {
  window: ViewWindow;
  traffic: {
    total_requests: number;
    total_failed: number;
    error_rate: number;
    p95: number;
    avg_rps: number;
  };
  delivery: {
    total_deploys: number;
    clean_deploys: number;
    regressions: number;
    rollbacks: number;
    success_rate: number;
  };
  root_causes: {
    kind: string;
    count: number;
    avg_duration_minutes: number;
  }[];
  slowest_routes: {
    service: string;
    route: string;
    requests: number;
    p95: number;
  }[];
}

export interface EfficiencyData {
  window: ViewWindow;
  totals: {
    requested_cpu_cores: number;
    p95_used_cpu_cores: number;
    cpu_utilization_pct: number;
    requested_mem_gb: number;
    p95_used_mem_gb: number;
    mem_utilization_pct: number;
    estimated_monthly_savings_usd: number;
  };
  workloads: {
    namespace: string;
    workload: string;
    pods: number;
    current: {
      req_cpu_m: number;
      req_mem_mi: number;
    };
    observed: {
      p95_cpu_m: number;
      peak_cpu_m: number;
      p95_mem_mi: number;
      peak_mem_mi: number;
    };
    recommended: {
      req_cpu_m: number;
      req_mem_mi: number;
    };
    monthly_savings_usd: number;
  }[];
}
