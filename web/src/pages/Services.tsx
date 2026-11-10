import { Link, useParams } from "react-router-dom";
import { useApi, useView, type Change, type Incident, type PodRow, type Point, type RouteRow, type ServiceRow,
  type ViewWindow } from "../api";
import { COLORS, changeMarkers, incidentBands, pick, timesOf } from "../charts";
import { TimeSeries } from "../components/TimeSeries";
import { Card, DataTable, ErrorBox, Loading, Readiness, Sparkline, StatTile } from "../components/ui";
import { fmtMs, fmtNum, fmtPct, fmtRps, fmtWhen } from "../format";
import { IncidentList } from "./Incidents";
import { PodsTable } from "./Infra";

export function ServicesTable({ rows }: { rows: ServiceRow[] }) {
  const view = useView();
  return (
    <DataTable rows={rows} rowKey={(r) => r.service} href={(r) => `/services/${r.service}${view.keep}`}
      initialSort={{ key: "rps", desc: true }}
      columns={[
        { key: "name", label: "Service", sort: (r) => r.service,
          render: (r) => <><strong>{r.service}</strong> <span className="muted small">{r.namespace}</span></> },
        { key: "ready", label: "Ready", render: (r) => <Readiness ready={r.ready} desired={r.desired} />,
          sort: (r) => r.ready / Math.max(1, r.desired) },
        { key: "rps", label: "Requests", align: "r", render: (r) => fmtRps(r.rps), sort: (r) => r.rps },
        { key: "err", label: "Failed", align: "r", render: (r) => fmtPct(r.error_rate), sort: (r) => r.error_rate },
        { key: "p95", label: "p95", align: "r", render: (r) => fmtMs(r.p95), sort: (r) => r.p95 },
        { key: "restarts", label: "Restarts", align: "r", render: (r) => (r.restarts ? `${r.restarts}${r.ooms ? ` (${r.ooms} OOM)` : ""}` : "0"),
          sort: (r) => r.restarts },
        { key: "spark", label: "Traffic in window", render: (r) => <Sparkline values={r.spark} /> },
      ]} />
  );
}

export default function Services() {
  const q = useApi<{ window: ViewWindow; services: ServiceRow[] }>("/services");
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={400} />;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Services</h1>
          <div className="sub">Every workload with its traffic, health and capacity.</div>
        </div>
      </div>
      <Card pad={false}>
        <ServicesTable rows={q.data.services} />
      </Card>
    </>
  );
}

interface ServiceDetailData {
  window: ViewWindow;
  service: string;
  namespace: string;
  kind: string;
  desired: number;
  ready: number;
  restarts: number;
  ooms: number;
  evictions: number;
  series: Point[];
  routes: RouteRow[];
  calls_out: { peer_service: string; peer_host: string; cps: number; error_rate: number; p95: number }[];
  calls_in: { caller: string; cps: number; error_rate: number; p95: number }[];
  releases: { release: string; first_seen: number; last_seen: number; requests: number; error_rate: number; p95: number }[];
  errors: { fingerprint: string; title: string; route: string; events: number; users: number; last_seen: number }[];
}

export function ServiceDetail() {
  const { name } = useParams();
  const view = useView();
  const q = useApi<ServiceDetailData>(`/services/${name}`);
  const incidents = useApi<{ incidents: Incident[] }>("/incidents");
  const changes = useApi<{ changes: Change[] }>("/changes");
  const pods = useApi<{ pods: PodRow[] }>("/pods", { workload: name });
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={500} />;
  const d = q.data;
  const w = d.window;
  const times = timesOf(d.series);
  const mine = (incidents.data?.incidents ?? []).filter((i) => i.affected_services.includes(d.service) || i.origin === d.service);
  const chart = {
    times, start: w.start, end: w.at, step: w.step,
    bands: incidentBands(mine),
    markers: changeMarkers(changes.data?.changes ?? [], (c) => c.target === d.service),
  };
  const last = d.series[d.series.length - 1];
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><Link to={`/services${view.keep}`}>Services</Link> / {d.service}</div>
          <h1>{d.service}</h1>
          <div className="sub" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <span className="chip">{d.namespace}</span>
            <span className="chip">{d.kind}</span>
            {d.releases.length > 0 && <span className="chip">release {d.releases[d.releases.length - 1].release}</span>}
          </div>
        </div>
      </div>

      <div className="tiles">
        <StatTile label="Requests" value={fmtRps(last?.rps)} delta="latest interval" />
        <StatTile label="Failed requests" value={fmtPct(last?.error_rate)} delta="latest interval" />
        <StatTile label="p95 latency" value={fmtMs(last?.p95)} delta="latest interval" />
        <StatTile label="Pods ready" value={<Readiness ready={d.ready} desired={d.desired} />} />
        <StatTile label="Restarts in window" value={d.restarts}
          delta={d.ooms || d.evictions ? `${d.ooms} OOM kills, ${d.evictions} evictions` : undefined}
          tone={d.ooms ? "bad" : undefined} />
      </div>

      {d.series.length > 0 && (
        <>
          <Card title="Requests per second">
            <TimeSeries {...chart} area format={fmtRps}
              series={[{ key: "rps", label: "Requests", color: COLORS[0], values: pick(d.series, times, (p) => p.rps) }]} />
          </Card>
          <div className="grid cols-2">
            <Card title="Failed requests">
              <TimeSeries {...chart} format={fmtPct}
                series={[{ key: "err", label: "Failed", color: COLORS[1], values: pick(d.series, times, (p) => p.error_rate) }]} />
            </Card>
            <Card title="Latency">
              <TimeSeries {...chart} format={fmtMs}
                series={[
                  { key: "p50", label: "p50", color: COLORS[2], values: pick(d.series, times, (p) => p.p50) },
                  { key: "p95", label: "p95", color: COLORS[0], values: pick(d.series, times, (p) => p.p95) },
                  { key: "p99", label: "p99", color: COLORS[1], values: pick(d.series, times, (p) => p.p99) },
                ]} />
            </Card>
          </div>
        </>
      )}

      {d.routes.length > 0 && (
        <Card title="Routes" pad={false}>
          <RoutesTable rows={d.routes.map((r) => ({ ...r, service: d.service }))} hideService />
        </Card>
      )}

      <div className="grid cols-2">
        <Card title="Calls out" pad={false}>
          <DataTable rows={d.calls_out} rowKey={(r) => r.peer_host}
            href={(r) => (r.peer_service ? `/services/${r.peer_service}${view.keep}` : undefined)}
            empty="This service makes no outbound calls."
            columns={[
              { key: "to", label: "To", render: (r) => r.peer_service ? <strong>{r.peer_service}</strong> : <code>{r.peer_host}</code> },
              { key: "cps", label: "Calls", align: "r", render: (r) => fmtRps(r.cps), sort: (r) => r.cps },
              { key: "err", label: "Failed", align: "r", render: (r) => fmtPct(r.error_rate), sort: (r) => r.error_rate },
              { key: "p95", label: "p95", align: "r", render: (r) => fmtMs(r.p95), sort: (r) => r.p95 },
            ]} />
        </Card>
        <Card title="Called by" pad={false}>
          <DataTable rows={d.calls_in} rowKey={(r) => r.caller} href={(r) => `/services/${r.caller}${view.keep}`}
            empty="No traced callers: traffic arrives from outside or from queues."
            columns={[
              { key: "from", label: "From", render: (r) => <strong>{r.caller}</strong> },
              { key: "cps", label: "Calls", align: "r", render: (r) => fmtRps(r.cps), sort: (r) => r.cps },
              { key: "err", label: "Failed", align: "r", render: (r) => fmtPct(r.error_rate), sort: (r) => r.error_rate },
              { key: "p95", label: "p95", align: "r", render: (r) => fmtMs(r.p95), sort: (r) => r.p95 },
            ]} />
        </Card>
      </div>

      <div className="grid cols-2">
        <Card title="Releases in window" pad={false}>
          <DataTable rows={[...d.releases].reverse()} rowKey={(r) => r.release}
            columns={[
              { key: "rel", label: "Release", render: (r) => <code>{r.release}</code> },
              { key: "first", label: "Serving from", render: (r) => fmtWhen(r.first_seen) },
              { key: "req", label: "Requests", align: "r", render: (r) => fmtNum(r.requests, 0) },
              { key: "err", label: "Failed", align: "r", render: (r) => fmtPct(r.error_rate) },
              { key: "p95", label: "p95", align: "r", render: (r) => fmtMs(r.p95) },
            ]} />
        </Card>
        <Card title="Top errors" pad={false}>
          <DataTable rows={d.errors} rowKey={(r) => r.fingerprint} empty="No errors in this window."
            columns={[
              { key: "title", label: "Error", wrap: true, render: (r) => <><div>{r.title}</div><div className="muted small">{r.route}</div></> },
              { key: "n", label: "Events", align: "r", render: (r) => fmtNum(r.events, 0), sort: (r) => r.events },
              { key: "last", label: "Last seen", render: (r) => fmtWhen(r.last_seen), sort: (r) => r.last_seen },
            ]} />
        </Card>
      </div>

      <div className="grid cols-main">
        <Card title="Pods" pad={false}>
          {pods.data ? <PodsTable rows={pods.data.pods} compact /> : <Loading />}
        </Card>
        <Card title="Incidents involving this service">
          <IncidentList incidents={mine} empty="None in this window." />
        </Card>
      </div>
    </>
  );
}

export function RoutesTable({ rows, hideService = false }: { rows: RouteRow[]; hideService?: boolean }) {
  const view = useView();
  const keep = view.keep.replace("?", "&");
  return (
    <DataTable rows={rows} rowKey={(r) => `${r.service}${r.route}`} initialSort={{ key: "rps", desc: true }}
      href={(r) => `/routes/detail?service=${encodeURIComponent(r.service ?? "")}&route=${encodeURIComponent(r.route)}${keep}`}
      columns={[
        ...(hideService ? [] : [{ key: "svc", label: "Service", sort: (r: RouteRow) => r.service ?? "",
          render: (r: RouteRow) => <strong>{r.service}</strong> }]),
        { key: "route", label: "Route", sort: (r) => r.route,
          render: (r) => <><code>{r.route}</code>{r.entry && <span className="chip" style={{ marginLeft: 8 }}>entry</span>}</> },
        { key: "rps", label: "Requests", align: "r", render: (r) => fmtRps(r.rps), sort: (r) => r.rps },
        { key: "err", label: "Failed", align: "r", render: (r) => fmtPct(r.error_rate), sort: (r) => r.error_rate },
        { key: "p50", label: "p50", align: "r", render: (r) => fmtMs(r.p50), sort: (r) => r.p50 },
        { key: "p95", label: "p95", align: "r", render: (r) => fmtMs(r.p95), sort: (r) => r.p95 },
        { key: "p99", label: "p99", align: "r", render: (r) => fmtMs(r.p99), sort: (r) => r.p99 },
        { key: "users", label: "Users", align: "r", render: (r) => fmtNum(r.users, 0), sort: (r) => r.users },
      ]} />
  );
}
