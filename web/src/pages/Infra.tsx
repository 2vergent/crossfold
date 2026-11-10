import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useApi, useView, type K8sEvent, type NodeRow, type PodRow, type UsagePoint, type ViewWindow } from "../api";
import { COLORS, pick, timesOf } from "../charts";
import { TimeSeries } from "../components/TimeSeries";
import { Card, DataTable, ErrorBox, Loading, StatTile } from "../components/ui";
import { fmtAgo, fmtCpu, fmtMem, fmtRps, fmtWhen } from "../format";

function Meter({ pct, warn = 80, bad = 92 }: { pct: number | null; warn?: number; bad?: number }) {
  if (pct == null) return <span className="muted">–</span>;
  const color = pct >= bad ? "var(--critical)" : pct >= warn ? "var(--warning)" : "var(--series-1)";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <span style={{ width: 72, height: 6, borderRadius: 3, background: "var(--grid)", overflow: "hidden", display: "inline-block" }}>
        <span style={{ display: "block", width: `${Math.min(100, pct)}%`, height: "100%", background: color, borderRadius: 3 }} />
      </span>
      <span className="num">{Math.round(pct)} %</span>
    </span>
  );
}

export function PodsTable({ rows, compact = false }: { rows: PodRow[]; compact?: boolean }) {
  const view = useView();
  return (
    <DataTable rows={rows} rowKey={(p) => p.pod} href={(p) => `/pods/${p.pod}${view.keep}`}
      initialSort={{ key: "pod", desc: false }}
      columns={[
        { key: "pod", label: "Pod", sort: (p) => p.pod, render: (p) => (
          <><span className="dot" style={{ background: p.ready ? "var(--good)" : "var(--critical)", marginRight: 8 }} />{p.pod}</>
        ) },
        ...(compact ? [] : [{ key: "ns", label: "Namespace", sort: (p: PodRow) => p.namespace, render: (p: PodRow) => p.namespace }]),
        { key: "node", label: "Node", sort: (p) => p.node, render: (p) => <span className="muted">{p.node}</span> },
        { key: "cpu", label: "CPU", align: "r", sort: (p) => p.cpu_m, render: (p) => `${fmtCpu(p.cpu_m)} / ${fmtCpu(p.req_cpu_m)}` },
        { key: "mem", label: "Memory / limit", align: "r", sort: (p) => (p.mem_mi ?? 0) / p.lim_mem_mi,
          render: (p) => <Meter pct={p.mem_mi == null ? null : (100 * p.mem_mi) / p.lim_mem_mi} warn={75} bad={90} /> },
        { key: "restarts", label: "Restarts", align: "r", sort: (p) => p.restarts,
          render: (p) => (p.restarts ? <span title={p.last_restart_reason}>{p.restarts}{p.last_restart_reason === "OOMKilled" ? " · OOM" : ""}</span> : "0") },
        { key: "age", label: "Age", sort: (p) => -p.created_at, render: (p) => <span className="muted">{fmtAgo(p.created_at)}</span> },
        ...(compact ? [] : [{ key: "img", label: "Image tag", render: (p: PodRow) => <code>{p.image.split(":").pop()}</code> }]),
      ]} />
  );
}

export function Pods() {
  const [ns, setNs] = useState("");
  const q = useApi<{ window: ViewWindow; pods: PodRow[] }>("/pods");
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={400} />;
  const namespaces = [...new Set(q.data.pods.map((p) => p.namespace))].sort();
  const rows = ns ? q.data.pods.filter((p) => p.namespace === ns) : q.data.pods;
  const notReady = q.data.pods.filter((p) => !p.ready).length;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Pods</h1>
          <div className="sub">{q.data.pods.length} pods, {notReady ? `${notReady} not ready` : "all ready"}, as of {fmtWhen(q.data.window.at)}.</div>
        </div>
        <span style={{ flex: 1 }} />
        <select className="control" value={ns} onChange={(e) => setNs(e.target.value)} aria-label="Namespace">
          <option value="">All namespaces</option>
          {namespaces.map((n) => <option key={n}>{n}</option>)}
        </select>
      </div>
      <Card pad={false}><PodsTable rows={rows} /></Card>
    </>
  );
}

function EventsTable({ events }: { events: K8sEvent[] }) {
  return (
    <DataTable rows={events} rowKey={(e) => `${e.ts}${e.reason}${e.name}`} empty="No Kubernetes events in this window."
      columns={[
        { key: "ts", label: "When", render: (e) => fmtWhen(e.ts), sort: (e) => e.ts },
        { key: "r", label: "Reason", render: (e) => (
          <><span className="dot" style={{ background: e.type === "Warning" ? "var(--warning)" : "var(--axis)", marginRight: 8 }} />{e.reason}</>
        ) },
        { key: "m", label: "Message", wrap: true, render: (e) => <span className="secondary">{e.message}</span> },
      ]} initialSort={{ key: "ts", desc: true }} />
  );
}

interface PodDetailData {
  window: ViewWindow;
  pod: string;
  namespace: string;
  workload: string;
  owner_name: string;
  node: string;
  image: string;
  created_at: number;
  last_seen: number;
  req_cpu_m: number;
  lim_cpu_m: number;
  req_mem_mi: number;
  lim_mem_mi: number;
  last_restart_reason: string;
  usage: UsagePoint[];
  served: { t: number; rps: number; failed: number }[];
  events: K8sEvent[];
}

export function PodDetail() {
  const { name } = useParams();
  const view = useView();
  const q = useApi<PodDetailData>(`/pods/${name}`);
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={400} />;
  const d = q.data;
  const w = d.window;
  const times = timesOf(d.usage);
  const chart = { times, start: w.start, end: w.at, step: Math.max(w.step, times.length > 1 ? times[1] - times[0] : w.step) };
  const flat = (v: number) => times.map(() => v);
  const gone = d.last_seen < w.at - 180;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><Link to={`/pods${view.keep}`}>Pods</Link> / {d.pod}</div>
          <h1>{d.pod}</h1>
          <div className="sub" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Link className="chip" to={`/services/${d.workload}${view.keep}`}>{d.workload}</Link>
            <Link className="chip" to={`/nodes/${d.node}${view.keep}`}>{d.node}</Link>
            <span className="chip"><code>{d.image}</code></span>
            {gone && <span className="chip">gone since {fmtWhen(d.last_seen)}</span>}
          </div>
        </div>
      </div>
      <div className="tiles">
        <StatTile label="Started" value={fmtAgo(d.created_at, w.at)} delta={fmtWhen(d.created_at)} />
        <StatTile label="CPU request / limit" value={`${fmtCpu(d.req_cpu_m)} / ${fmtCpu(d.lim_cpu_m)}`} />
        <StatTile label="Memory request / limit" value={`${fmtMem(d.req_mem_mi)} / ${fmtMem(d.lim_mem_mi)}`} />
        <StatTile label="Last restart" value={d.last_restart_reason || "None"} tone={d.last_restart_reason === "OOMKilled" ? "bad" : undefined} />
      </div>
      <div className="grid cols-2">
        <Card title="Memory">
          <TimeSeries {...chart} format={fmtMem} floor={d.lim_mem_mi}
            series={[
              { key: "mem", label: "Used", color: COLORS[0], values: pick(d.usage, times, (p) => p.mem_mi) },
              { key: "lim", label: "Limit", color: "var(--critical)", values: flat(d.lim_mem_mi) },
              { key: "req", label: "Request", color: "var(--compare)", values: flat(d.req_mem_mi) },
            ]} />
        </Card>
        <Card title="CPU">
          <TimeSeries {...chart} format={fmtCpu}
            series={[
              { key: "cpu", label: "Used", color: COLORS[0], values: pick(d.usage, times, (p) => p.cpu_m) },
              { key: "req", label: "Request", color: "var(--compare)", values: flat(d.req_cpu_m) },
            ]} />
        </Card>
      </div>
      {d.served.length > 0 && (
        <Card title="Requests served">
          <TimeSeries times={timesOf(d.served)} start={w.start} end={w.at} step={w.step} format={fmtRps} area
            series={[{ key: "rps", label: "Requests", color: COLORS[0], values: pick(d.served, timesOf(d.served), (p) => p.rps) }]} />
        </Card>
      )}
      <Card title="Events" pad={false}><EventsTable events={d.events} /></Card>
    </>
  );
}

export function Nodes() {
  const view = useView();
  const q = useApi<{ window: ViewWindow; nodes: NodeRow[] }>("/nodes");
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={300} />;
  const pressured = q.data.nodes.filter((n) => n.mem_pressure);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Nodes</h1>
          <div className="sub">{q.data.nodes.length} nodes{pressured.length ? `, ${pressured.length} under memory pressure` : ""}, as of {fmtWhen(q.data.window.at)}.</div>
        </div>
      </div>
      <Card pad={false}>
        <DataTable rows={q.data.nodes} rowKey={(n) => n.node} href={(n) => `/nodes/${n.node}${view.keep}`}
          columns={[
            { key: "node", label: "Node", sort: (n) => n.node, render: (n) => (
              <><span className="dot" style={{ background: n.mem_pressure ? "var(--critical)" : "var(--good)", marginRight: 8 }} /><strong>{n.node}</strong></>
            ) },
            { key: "pool", label: "Pool", sort: (n) => n.pool, render: (n) => n.pool },
            { key: "type", label: "Instance", render: (n) => <span className="muted">{n.instance_type}</span> },
            { key: "cpu", label: "CPU used", sort: (n) => n.cpu_pct, render: (n) => <Meter pct={n.cpu_pct} /> },
            { key: "mem", label: "Memory used", sort: (n) => n.mem_pct, render: (n) => <Meter pct={n.mem_pct} /> },
            { key: "req", label: "CPU requested", align: "r", render: (n) => `${Math.round((100 * (n.req_cpu_m ?? 0)) / n.cpu_alloc_m)} %` },
            { key: "pods", label: "Pods", align: "r", sort: (n) => n.pods, render: (n) => n.pods },
            { key: "cond", label: "Conditions", render: (n) => (n.mem_pressure ? <span className="badge critical"><span className="dot" style={{ background: "var(--critical)" }} />MemoryPressure</span> : <span className="muted">Ready</span>) },
          ]} />
      </Card>
    </>
  );
}

interface NodeDetailData extends NodeRow {
  window: ViewWindow;
  usage: UsagePoint[];
  pressure: { t: number; pressure: number }[];
  pods_on_node: PodRow[];
  events: K8sEvent[];
}

export function NodeDetail() {
  const { name } = useParams();
  const view = useView();
  const q = useApi<NodeDetailData>(`/nodes/${name}`);
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={400} />;
  const d = q.data;
  const w = d.window;
  const times = timesOf(d.usage);
  const bands = d.pressure.filter((p) => p.pressure).map((p) => ({ start: p.t, end: p.t + w.step, label: "MemoryPressure" }));
  const chart = { times, start: w.start, end: w.at, step: w.step, bands };
  const capMem = d.mem_alloc_mi;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><Link to={`/nodes${view.keep}`}>Nodes</Link> / {d.node}</div>
          <h1>{d.node}</h1>
          <div className="sub" style={{ display: "flex", gap: 8 }}>
            <span className="chip">{d.pool}</span><span className="chip">{d.instance_type}</span><span className="chip">kubelet {d.kubelet_version}</span>
          </div>
        </div>
      </div>
      <div className="tiles">
        <StatTile label="CPU used" value={<Meter pct={d.cpu_pct} />} delta={`${fmtCpu(d.cpu_m)} of ${fmtCpu(d.cpu_alloc_m)} allocatable`} />
        <StatTile label="Memory used" value={<Meter pct={d.mem_pct} />} delta={`${fmtMem(d.mem_mi)} of ${fmtMem(capMem)}`} />
        <StatTile label="Pods" value={`${d.pods} / ${d.pods_alloc}`} />
        <StatTile label="Condition" value={d.mem_pressure ? "MemoryPressure" : "Ready"} tone={d.mem_pressure ? "bad" : "good"} />
      </div>
      <div className="grid cols-2">
        <Card title="Memory">
          <TimeSeries {...chart} format={fmtMem} floor={capMem}
            series={[
              { key: "mem", label: "Used", color: COLORS[0], values: pick(d.usage, times, (p) => p.mem_mi) },
              { key: "cap", label: "Allocatable", color: "var(--compare)", values: times.map(() => capMem) },
            ]} />
        </Card>
        <Card title="CPU">
          <TimeSeries {...chart} format={fmtCpu}
            series={[
              { key: "cpu", label: "Used", color: COLORS[0], values: pick(d.usage, times, (p) => p.cpu_m) },
              { key: "cap", label: "Allocatable", color: "var(--compare)", values: times.map(() => d.cpu_alloc_m) },
            ]} />
        </Card>
      </div>
      <Card title="Pods on this node" pad={false}><PodsTable rows={d.pods_on_node} /></Card>
      <Card title="Events" pad={false}><EventsTable events={d.events} /></Card>
    </>
  );
}

interface NamespaceRow {
  namespace: string;
  workloads: string[];
  pods: number;
  ready: number;
  cpu_m: number;
  req_cpu_m: number;
  mem_mi: number;
  req_mem_mi: number;
  lim_mem_mi: number;
  restarts: number;
}

export function Namespaces() {
  const view = useView();
  const q = useApi<{ window: ViewWindow; namespaces: NamespaceRow[] }>("/namespaces");
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={300} />;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Namespaces</h1>
          <div className="sub">What each namespace runs and how much of its requested capacity it uses.</div>
        </div>
      </div>
      <Card pad={false}>
        <DataTable rows={q.data.namespaces} rowKey={(n) => n.namespace}
          columns={[
            { key: "ns", label: "Namespace", sort: (n) => n.namespace, render: (n) => <strong>{n.namespace}</strong> },
            { key: "wl", label: "Workloads", wrap: true, render: (n) => (
              <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                {n.workloads.map((wl) => <Link key={wl} className="chip" to={`/services/${wl}${view.keep}`}>{wl}</Link>)}
              </span>
            ) },
            { key: "pods", label: "Pods ready", align: "r", render: (n) => `${n.ready}/${n.pods}` },
            { key: "cpu", label: "CPU used / requested", align: "r", sort: (n) => n.cpu_m / Math.max(1, n.req_cpu_m),
              render: (n) => `${fmtCpu(n.cpu_m)} / ${fmtCpu(n.req_cpu_m)}` },
            { key: "mem", label: "Memory used / requested", align: "r", sort: (n) => n.mem_mi / Math.max(1, n.req_mem_mi),
              render: (n) => `${fmtMem(n.mem_mi)} / ${fmtMem(n.req_mem_mi)}` },
            { key: "r", label: "Restarts", align: "r", render: (n) => n.restarts, sort: (n) => n.restarts },
          ]} />
      </Card>
    </>
  );
}
