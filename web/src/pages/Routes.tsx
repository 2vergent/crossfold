import { Link, useParams, useSearchParams } from "react-router-dom";
import { useApi, useView, type Point, type RouteRow, type ViewWindow } from "../api";
import { COLORS, pick, timesOf } from "../charts";
import { TimeSeries } from "../components/TimeSeries";
import { Card, DataTable, Empty, ErrorBox, Loading } from "../components/ui";
import { fmtFull, fmtMs, fmtNum, fmtPct, fmtRps, fmtWhen } from "../format";
import { RoutesTable } from "./Services";

export default function Routes() {
  const q = useApi<{ window: ViewWindow; routes: RouteRow[] }>("/routes");
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={400} />;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Routes</h1>
          <div className="sub">Every endpoint and consumer with traffic in this window; entry routes are where users come in.</div>
        </div>
      </div>
      <Card pad={false}>
        <RoutesTable rows={q.data.routes} />
      </Card>
    </>
  );
}

interface RouteDetailData {
  window: ViewWindow;
  service: string;
  route: string;
  series: Point[];
  by_release: { t: number; release: string; rps: number; p95: number }[];
  downstream: { peer_service: string; peer_host: string; callee: string; per_request: number; avg_ms: number; error_rate: number }[];
  samples: { trace_id: string; ts_ms: number; duration_ms: number; status: string; http_status: number; release: string; pod: string }[];
  errors: { fingerprint: string; title: string; events: number; last_seen: number }[];
}

const N_PLUS_ONE = 5;

export function RouteDetail() {
  const [params] = useSearchParams();
  const view = useView();
  const service = params.get("service") ?? "";
  const route = params.get("route") ?? "";
  const q = useApi<RouteDetailData>(service && route ? "/routes/detail" : null, { service, route });
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={500} />;
  const d = q.data;
  const w = d.window;
  const times = timesOf(d.series);
  const releases = [...new Set(d.by_release.map((r) => r.release))];
  const chart = { times, start: w.start, end: w.at, step: w.step };
  const suspicious = d.downstream.filter((c) => c.per_request >= N_PLUS_ONE);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs">
            <Link to={`/routes${view.keep}`}>Routes</Link> / <Link to={`/services/${d.service}${view.keep}`}>{d.service}</Link>
          </div>
          <h1><code style={{ fontSize: 20 }}>{d.route}</code></h1>
          <div className="sub">on {d.service}</div>
        </div>
      </div>

      <div className="grid cols-2">
        <Card title="p95 latency by release">
          <TimeSeries {...chart} format={fmtMs}
            series={releases.slice(-4).map((rel, i) => ({
              key: rel, label: rel, color: COLORS[i % COLORS.length],
              values: pick(d.by_release.filter((r) => r.release === rel), times, (p) => p.p95),
            }))} />
        </Card>
        <Card title="Latency">
          <TimeSeries {...chart} format={fmtMs}
            series={[
              { key: "p50", label: "p50", color: COLORS[2], values: pick(d.series, times, (p) => p.p50) },
              { key: "p95", label: "p95", color: COLORS[0], values: pick(d.series, times, (p) => p.p95) },
              { key: "p99", label: "p99", color: COLORS[1], values: pick(d.series, times, (p) => p.p99) },
            ]} />
        </Card>
        <Card title="Requests per second">
          <TimeSeries {...chart} area format={fmtRps}
            series={[{ key: "rps", label: "Requests", color: COLORS[0], values: pick(d.series, times, (p) => p.rps) }]} />
        </Card>
        <Card title="Failed requests">
          <TimeSeries {...chart} format={fmtPct}
            series={[{ key: "err", label: "Failed", color: COLORS[1], values: pick(d.series, times, (p) => p.error_rate) }]} />
        </Card>
      </div>

      <Card title="Downstream calls per request"
        right={<span className="muted small">From traces in the last 15 minutes of the window</span>} pad={false}>
        {suspicious.length > 0 && (
          <div className="error-box" style={{ margin: "8px 16px 0" }}>
            Each request makes {suspicious.map((c) => `${fmtNum(c.per_request, 1)} calls to ${c.peer_service || c.peer_host}`).join(" and ")}:
            a likely N+1 query pattern.
          </div>
        )}
        <DataTable rows={d.downstream} rowKey={(r) => `${r.peer_host}${r.callee}`} empty="No outbound calls traced for this route."
          columns={[
            { key: "to", label: "Calls", render: (r) => r.peer_service ? <strong>{r.peer_service}</strong> : <code>{r.peer_host}</code> },
            { key: "op", label: "Operation", render: (r) => <code>{r.callee}</code> },
            { key: "per", label: "Per request", align: "r", sort: (r) => r.per_request,
              render: (r) => <span style={{ fontWeight: r.per_request >= N_PLUS_ONE ? 700 : undefined }}>{fmtNum(r.per_request, 2)}</span> },
            { key: "avg", label: "Avg time", align: "r", render: (r) => fmtMs(r.avg_ms), sort: (r) => r.avg_ms },
            { key: "err", label: "Failed", align: "r", render: (r) => fmtPct(r.error_rate), sort: (r) => r.error_rate },
          ]} />
      </Card>

      <div className="grid cols-main">
        <Card title="Slowest and failed requests" pad={false}>
          <DataTable rows={d.samples} rowKey={(r) => r.trace_id} href={(r) => `/traces/${r.trace_id}${view.keep}`}
            empty="No raw traces in this window; they are kept for a few days."
            columns={[
              { key: "when", label: "When", render: (r) => fmtWhen(r.ts_ms / 1000) },
              { key: "dur", label: "Duration", align: "r", render: (r) => fmtMs(r.duration_ms) },
              { key: "st", label: "Result", render: (r) => (r.status === "error" ? <span className="badge"><span className="dot" style={{ background: "var(--critical)" }} />{r.http_status || "error"}</span> : r.http_status || "ok") },
              { key: "rel", label: "Release", render: (r) => <code>{r.release}</code> },
              { key: "pod", label: "Pod", render: (r) => <span className="muted">{r.pod}</span> },
            ]} />
        </Card>
        <Card title="Errors on this route" pad={false}>
          <DataTable rows={d.errors} rowKey={(r) => r.fingerprint} empty="No errors in this window."
            columns={[
              { key: "t", label: "Error", wrap: true, render: (r) => r.title },
              { key: "n", label: "Events", align: "r", render: (r) => fmtNum(r.events, 0) },
              { key: "l", label: "Last", render: (r) => fmtWhen(r.last_seen) },
            ]} />
        </Card>
      </div>
    </>
  );
}

interface Span {
  span_id: string;
  parent_span_id: string;
  kind: string;
  service: string;
  pod: string;
  release: string;
  route: string;
  http_status: number;
  status: string;
  start_ms: number;
  duration_ms: number;
  peer_service: string;
  peer_host: string;
  user_id: string;
}

export function Trace() {
  const { id } = useParams();
  const view = useView();
  const q = useApi<{ trace_id: string; spans: Span[]; errors: { service: string; title: string }[] }>(`/traces/${id}`);
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={300} />;
  const spans = q.data.spans;
  const byParent = new Map<string, Span[]>();
  for (const s of spans) byParent.set(s.parent_span_id, [...(byParent.get(s.parent_span_id) ?? []), s]);
  const ordered: { s: Span; depth: number }[] = [];
  const walk = (parent: string, depth: number) => {
    for (const s of (byParent.get(parent) ?? []).sort((a, b) => a.start_ms - b.start_ms)) {
      ordered.push({ s, depth });
      walk(s.span_id, depth + 1);
    }
  };
  walk("", 0);
  if (!ordered.length) return <Empty>This trace has no root span.</Empty>;
  const root = ordered[0].s;
  const t0 = Math.min(...spans.map((s) => s.start_ms));
  const total = Math.max(...spans.map((s) => s.start_ms + s.duration_ms)) - t0;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs">Trace / <code>{q.data.trace_id}</code></div>
          <h1>{root.service} <code style={{ fontSize: 18 }}>{root.route}</code></h1>
          <div className="sub">
            {fmtFull(root.start_ms / 1000)} · {fmtMs(total)} · {spans.length} spans ·{" "}
            {new Set(spans.map((s) => s.service)).size} services{root.user_id ? ` · ${root.user_id}` : ""}
          </div>
        </div>
      </div>
      {q.data.errors.length > 0 && (
        <div className="error-box">{q.data.errors.map((e) => `${e.service}: ${e.title}`).join(" · ")}</div>
      )}
      <Card title="Waterfall">
        <div className="wf">
          {ordered.map(({ s, depth }) => {
            const left = ((s.start_ms - t0) / total) * 100;
            const width = Math.max(0.3, (s.duration_ms / total) * 100);
            const color = s.status === "error" ? "var(--critical)" : s.kind === "client" ? "var(--series-3)" : "var(--series-1)";
            return (
              <div key={s.span_id} className="wf-row">
                <div className="wf-label" style={{ paddingLeft: depth * 14 }}>
                  {s.kind === "client" ? (
                    <span className="secondary">→ {s.peer_service || s.peer_host} <code>{s.route}</code></span>
                  ) : (
                    <><Link className="link" to={`/services/${s.service}${view.keep}`}>{s.service}</Link> <code>{s.route}</code></>
                  )}
                </div>
                <div className="wf-track">
                  <div className="wf-bar" style={{ left: `${left}%`, width: `${width}%`, background: color }} />
                  <span className="wf-dur" style={left + width > 85 ? { right: `${100 - left + 0.5}%` } : { left: `${left + width + 0.5}%` }}>
                    {fmtMs(s.duration_ms)}{s.http_status >= 400 ? ` · ${s.http_status}` : ""}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="legend" style={{ marginTop: 10 }}>
          <span><span className="key" style={{ background: "var(--series-1)", height: 8 }} />Work in a service</span>
          <span><span className="key" style={{ background: "var(--series-3)", height: 8 }} />Outbound call</span>
          <span><span className="key" style={{ background: "var(--critical)", height: 8 }} />Failed</span>
          <span className="muted">Started {fmtWhen(root.start_ms / 1000)}</span>
        </div>
      </Card>
    </>
  );
}
