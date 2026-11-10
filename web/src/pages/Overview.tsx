import { Link } from "react-router-dom";
import { useApi, useView, type Change, type Incident, type Point, type ServiceRow, type ViewWindow } from "../api";
import { COLORS, changeMarkers, incidentBands, pick, timesOf } from "../charts";
import { TimeSeries } from "../components/TimeSeries";
import { Card, ErrorBox, Loading, StatTile } from "../components/ui";
import { fmtChange, fmtMs, fmtPct, fmtRps, fmtTime } from "../format";
import { IncidentList } from "./Incidents";
import { ChangeList } from "./Changes";
import { ServicesTable } from "./Services";

interface Kpis {
  rps: number | null;
  error_rate: number | null;
  p95: number | null;
}

interface OverviewData {
  window: ViewWindow;
  fresh_until: number;
  now: Kpis;
  yesterday: Kpis;
  series: Point[];
  series_yesterday: { t: number; rps: number | null }[];
  capacity: {
    desired_pods: number;
    ready_pods: number;
    down: number;
    restart_count: number;
    oom_count: number;
    eviction_count: number;
    nodes_under_pressure: number;
    nodes: number;
  };
  incidents: Incident[];
  services: ServiceRow[];
  changes: Change[];
}

/** Tone of a change where higher is worse (errors, latency). */
function worse(now: number | null, then: number | null, slack = 1.25): "good" | "bad" | undefined {
  if (now == null || then == null || then === 0) return undefined;
  return now > then * slack ? "bad" : undefined;
}

export default function Overview() {
  const view = useView();
  const q = useApi<OverviewData>("/overview");
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={480} />;
  const d = q.data;
  const w = d.window;
  const times = timesOf(d.series, d.series_yesterday.filter((p) => p.t >= w.start && p.t <= w.at));
  const bands = incidentBands(d.incidents);
  const markers = changeMarkers(d.changes);
  const open = d.incidents.filter((i) => i.status === "open");
  const chartProps = { times, start: w.start, end: w.at, step: w.step, bands, markers };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <div className="sub">
            {w.cluster} · user-facing traffic, what broke and what changed · data through {fmtTime(d.fresh_until)}
          </div>
        </div>
      </div>

      <div className="tiles">
        <StatTile label="Requests" value={fmtRps(d.now.rps)}
          delta={fmtChange(d.now.rps, d.yesterday.rps) ? `${fmtChange(d.now.rps, d.yesterday.rps)} vs yesterday` : "last 5 min"} />
        <StatTile label="Failed requests" value={fmtPct(d.now.error_rate)} tone={worse(d.now.error_rate, d.yesterday.error_rate, 2)}
          delta={d.yesterday.error_rate != null ? `${fmtPct(d.yesterday.error_rate)} yesterday` : "last 5 min"} />
        <StatTile label="p95 latency" value={fmtMs(d.now.p95)} tone={worse(d.now.p95, d.yesterday.p95)}
          delta={d.yesterday.p95 != null ? `${fmtMs(d.yesterday.p95)} yesterday` : "last 5 min"} />
        <StatTile label="Pods ready" value={`${d.capacity.ready_pods ?? 0}/${d.capacity.desired_pods ?? 0}`}
          tone={d.capacity.ready_pods < d.capacity.desired_pods ? "bad" : undefined}
          delta={`${d.capacity.restart_count ?? 0} restarts, ${d.capacity.oom_count ?? 0} OOM kills in window`} />
        <StatTile label="Incidents" value={open.length ? `${open.length} ongoing` : "None ongoing"}
          tone={open.length ? "bad" : "good"} delta={`${d.incidents.length} in this window`} />
      </div>

      <Card title="User-facing requests per second">
        <TimeSeries {...chartProps} height={220} area format={(v) => fmtRps(v)}
          series={[
            { key: "now", label: "Requests", color: COLORS[0], values: pick(d.series, times, (p) => p.rps) },
            { key: "yday", label: "Same time yesterday", color: "var(--compare)",
              values: pick(d.series_yesterday, times, (p) => p.rps) },
          ]} />
      </Card>

      <div className="grid cols-2">
        <Card title="Failed requests">
          <TimeSeries {...chartProps} format={fmtPct}
            series={[{ key: "err", label: "Failed", color: COLORS[1], values: pick(d.series, times, (p) => p.error_rate) }]} />
        </Card>
        <Card title="p95 latency">
          <TimeSeries {...chartProps} format={fmtMs}
            series={[{ key: "p95", label: "p95", color: COLORS[0], values: pick(d.series, times, (p) => p.p95) }]} />
        </Card>
      </div>

      <div className="grid cols-main">
        <Card title="Incidents" right={<Link className="link small" to={`/incidents${view.keep}`}>All incidents</Link>}>
          <IncidentList incidents={d.incidents.slice(0, 6)} empty="No incidents in this window." />
        </Card>
        <Card title="Recent changes" right={<Link className="link small" to={`/changes${view.keep}`}>Timeline</Link>}>
          <ChangeList changes={d.changes.slice(0, 10)} />
        </Card>
      </div>

      <Card title="Services" right={<span className="muted small">Traffic and health over the last 5 minutes</span>} pad={false}>
        <ServicesTable rows={d.services} />
      </Card>
    </>
  );
}
