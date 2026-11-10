import { Link, useParams } from "react-router-dom";
import { useApi, useView, type Change, type Evidence, type Incident, type Point, type Symptom, type ViewWindow } from "../api";
import { COLORS, changeMarkers, pick, timesOf } from "../charts";
import { TimeSeries } from "../components/TimeSeries";
import { Card, DataTable, Empty, ErrorBox, KindIcon, Loading, ROOT_LABEL, Severity, StatusBadge } from "../components/ui";
import { fmtDuration, fmtFull, fmtMs, fmtPct, fmtRps, fmtWhen } from "../format";
import { ChangeList } from "./Changes";

function title(i: Incident): string {
  if (i.origin_kind === "node") return `Memory pressure on ${i.origin}`;
  const what = i.signal === "errors" ? "failing" : i.signal === "latency" ? "slow" : "restarting";
  return `${i.origin} ${what}`;
}

export function IncidentList({ incidents, empty }: { incidents: Incident[]; empty: string }) {
  const view = useView();
  if (!incidents.length) return <Empty>{empty}</Empty>;
  return (
    <div className="list">
      {incidents.map((i) => (
        <Link key={i.id} to={`/incidents/${i.id}${view.keep}`} className="list-item">
          <KindIcon kind={i.root_kind} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className="title">{title(i)}</span>
              <Severity level={i.severity} />
              {i.status === "open" && <StatusBadge open />}
            </div>
            <div className="secondary" style={{ marginTop: 2 }}>{i.root_summary}</div>
            <div className="meta">
              {fmtWhen(i.started_at)} · {fmtDuration((i.ended_at ?? i.last_symptom_at) - i.started_at)} ·{" "}
              {i.affected_services.length} service{i.affected_services.length === 1 ? "" : "s"} affected
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}

export default function Incidents() {
  const q = useApi<{ window: ViewWindow; incidents: Incident[] }>("/incidents");
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={300} />;
  const list = q.data.incidents;
  const byCause = list.reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.root_kind]: (acc[i.root_kind] ?? 0) + 1 }), {});
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Incidents</h1>
          <div className="sub">
            Symptoms users felt, grouped by cause and explained by the evidence around them.{" "}
            {Object.entries(byCause).map(([k, n]) => `${n} ${ROOT_LABEL[k]?.toLowerCase() ?? k}`).join(" · ")}
          </div>
        </div>
      </div>
      <Card>
        <IncidentList incidents={list} empty="No incidents in this window. Try a longer range." />
      </Card>
    </>
  );
}

interface IncidentDetailData extends Incident {
  evidence: Evidence[];
  symptoms: Symptom[];
  context: { start: number; end: number; origin_series: Point[] };
  changes: Change[];
}

export function IncidentDetail() {
  const { id } = useParams();
  const view = useView();
  const q = useApi<IncidentDetailData>(`/incidents/${id}`);
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading height={400} />;
  const i = q.data;
  const end = i.ended_at ?? i.last_symptom_at;
  const series = i.context.origin_series;
  const times = timesOf(series);
  const band = [{ start: i.started_at, end, label: i.root_summary }];
  const markers = changeMarkers(i.changes);
  const chart = { times, start: i.context.start, end: i.context.end, step: 60, bands: band, markers };
  const top = i.evidence[0];
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><Link to={`/incidents${view.keep}`}>Incidents</Link> / {i.id}</div>
          <h1>{title(i)}</h1>
          <div className="sub" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Severity level={i.severity} />
            <StatusBadge open={i.status === "open"} />
            <span>{fmtFull(i.started_at)} · {fmtDuration(end - i.started_at)}</span>
          </div>
        </div>
      </div>

      <Card title="Most likely cause">
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <KindIcon kind={i.root_kind} />
          <div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{i.root_summary}</div>
            <div className="secondary small" style={{ marginTop: 4 }}>
              {top && i.root_kind !== "unknown"
                ? `${ROOT_LABEL[i.root_kind] ?? i.root_kind} evidence, confidence ${Math.round(top.score * 100)} %. `
                : "Nothing in deploys, dependencies, nodes, changes or traffic lines up with this. "}
              {i.origin_kind === "service"
                ? <>Symptoms started at <Link className="link" to={`/services/${i.origin}${view.keep}`}>{i.origin}</Link>
                  {i.affected_services.length > 1 && <> and spread to {i.affected_services.filter((s) => s !== i.origin).join(", ")}</>}.</>
                : <>It hosted {i.affected_services.join(", ")}.</>}
            </div>
          </div>
        </div>
      </Card>

      {series.length > 0 && (
        <div className="grid cols-3">
          <Card title={`${i.origin} requests`}>
            <TimeSeries {...chart} height={170} format={fmtRps}
              series={[{ key: "rps", label: "Requests", color: COLORS[0], values: pick(series, times, (p) => p.rps) }]} />
          </Card>
          <Card title={`${i.origin} failed requests`}>
            <TimeSeries {...chart} height={170} format={fmtPct}
              series={[{ key: "err", label: "Failed", color: COLORS[1], values: pick(series, times, (p) => p.error_rate) }]} />
          </Card>
          <Card title={`${i.origin} p95 latency`}>
            <TimeSeries {...chart} height={170} format={fmtMs}
              series={[{ key: "p95", label: "p95", color: COLORS[0], values: pick(series, times, (p) => p.p95) }]} />
          </Card>
        </div>
      )}

      <div className="grid cols-main">
        <Card title="Evidence" right={<span className="muted small">Ranked by how well it explains the symptoms</span>}>
          {i.evidence.length ? (
            <div className="evidence">
              {i.evidence.map((e, k) => (
                <div key={k} className={`ev${k === 0 && e.score >= 0.4 ? " top" : ""}`}>
                  <KindIcon kind={e.kind} />
                  <div>
                    <div style={{ fontWeight: 600 }}>{ROOT_LABEL[e.kind] ?? e.kind}</div>
                    <div className="secondary">{e.summary}</div>
                    <div className="muted small">{fmtWhen(e.at)}</div>
                  </div>
                  <div className="score" title={`Score ${Math.round(e.score * 100)} %`}><span style={{ width: `${e.score * 100}%` }} /></div>
                </div>
              ))}
            </div>
          ) : (
            <Empty>No supporting evidence was found.</Empty>
          )}
        </Card>
        <Card title="Changes and warnings around it">
          <ChangeList changes={i.changes.slice(0, 12)} />
        </Card>
      </div>

      {i.symptoms.length > 0 && (
        <Card title="Symptoms" pad={false}>
          <DataTable rows={i.symptoms} rowKey={(s) => `${s.service}${s.route}${s.start}`}
            href={(s) => `/routes/detail?service=${encodeURIComponent(s.service)}&route=${encodeURIComponent(s.route)}${view.keep.replace("?", "&")}`}
            columns={[
              { key: "svc", label: "Service", render: (s) => s.service },
              { key: "route", label: "Route", render: (s) => <code>{s.route}</code> },
              { key: "sig", label: "Signal", render: (s) => s.signals.join(", ") },
              { key: "start", label: "Started", render: (s) => fmtWhen(s.start), sort: (s) => s.start },
              { key: "dur", label: "Lasted", render: (s) => fmtDuration(s.end - s.start) },
              { key: "err", label: "Peak failed", align: "r", render: (s) => fmtPct(s.peak_error_rate), sort: (s) => s.peak_error_rate },
              { key: "p95", label: "p95 normal → peak", align: "r", render: (s) => `${fmtMs(s.base_p95_ms)} → ${fmtMs(s.peak_p95_ms)}` },
            ]} />
        </Card>
      )}
    </>
  );
}
