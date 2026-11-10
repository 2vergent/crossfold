import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmtDayTime, fmtTime, fmtWhen } from "../format";

export interface Series {
  key: string;
  label: string;
  color: string;
  values: (number | null)[];
}

export interface Marker {
  t: number;
  label: string;
}

export interface Band {
  start: number;
  end: number;
  label: string;
}

interface Props {
  times: number[];
  series: Series[];
  start: number;
  end: number;
  step: number;
  format: (v: number) => string;
  height?: number;
  markers?: Marker[];
  bands?: Band[];
  area?: boolean;
  floor?: number;
}

const M = { top: 10, right: 12, bottom: 24, left: 52 };
const TIME_STEPS = [300, 900, 1800, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86400, 2 * 86400];

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * exp >= v) return m * exp;
  return 10 * exp;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Time series with one y-axis, a crosshair tooltip, incident bands and change markers. */
export function TimeSeries({ times, series, start, end, step, format, height = 200, markers = [], bands = [],
  area = false, floor }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const plotW = width - M.left - M.right;
  const plotH = height - M.top - M.bottom;

  const yMax = useMemo(() => {
    let max = floor ?? 0;
    for (const s of series) for (const v of s.values) if (v != null && v > max) max = v;
    return niceMax(max * 1.08);
  }, [series, floor]);

  const x = (t: number) => M.left + ((t - start) / Math.max(1, end - start)) * plotW;
  const y = (v: number) => M.top + plotH - (v / yMax) * plotH;

  const paths = useMemo(
    () =>
      series.map((s) => {
        let d = "";
        let fill = "";
        let prevT: number | null = null;
        let segStart: number | null = null;
        times.forEach((t, i) => {
          const v = s.values[i];
          const gap = prevT !== null && t - prevT > step * 2.5;
          if (v == null || gap) {
            if (segStart !== null && prevT !== null) fill += `L${x(prevT)},${y(0)}L${x(segStart)},${y(0)}Z`;
            segStart = null;
          }
          if (v == null) {
            prevT = null;
            return;
          }
          if (segStart === null) {
            d += `M${x(t)},${y(v)}`;
            fill += `M${x(t)},${y(0)}L${x(t)},${y(v)}`;
            segStart = t;
          } else {
            d += `L${x(t)},${y(v)}`;
            fill += `L${x(t)},${y(v)}`;
          }
          prevT = t;
        });
        if (segStart !== null && prevT !== null) fill += `L${x(prevT)},${y(0)}L${x(segStart)},${y(0)}Z`;
        return { d, fill };
      }),
    [series, times, width, height, yMax, start, end, step],
  );

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const tStep = TIME_STEPS.find((s) => (end - start) / s <= Math.max(3, Math.floor(plotW / 110))) ?? 7 * 86400;
  const tTicks: number[] = [];
  const offset = new Date(start * 1000).getTimezoneOffset() * 60;
  for (let t = Math.ceil((start - offset) / tStep) * tStep + offset; t <= end; t += tStep) tTicks.push(t);
  const multiDay = end - start > 86400;

  function onMove(e: React.MouseEvent<SVGRectElement>) {
    const box = (e.currentTarget as SVGRectElement).getBoundingClientRect();
    const t = start + ((e.clientX - box.left) / box.width) * (end - start);
    let best = -1;
    let bestD = Infinity;
    times.forEach((tt, i) => {
      const d = Math.abs(tt - t);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    setHover(best >= 0 && bestD <= step * 1.5 ? best : null);
  }

  const ht = hover !== null ? times[hover] : null;
  const near = ht !== null ? markers.filter((m) => Math.abs(m.t - ht) <= Math.max(step, (end - start) / 80)) : [];
  const inBand = ht !== null ? bands.filter((b) => b.start <= ht && ht <= b.end) : [];
  const tipLeft = ht !== null && x(ht) > width * 0.6;

  return (
    <div className="chart" ref={ref}>
      {(series.length > 1 || bands.length > 0 || markers.length > 0) && (
        <div className="legend" style={{ marginBottom: 6 }}>
          {series.length > 1 &&
            series.map((s) => (
              <span key={s.key}>
                <span className="key" style={{ background: s.color }} />
                {s.label}
              </span>
            ))}
          {bands.length > 0 && (
            <span>
              <span className="key band" />
              Incident
            </span>
          )}
          {markers.length > 0 && (
            <span>
              <span className="key marker" />
              Deploy or change
            </span>
          )}
        </div>
      )}
      <svg width={width} height={height} role="img" aria-label={series.map((s) => s.label).join(", ")}>
        {bands.map((b, i) => (
          <rect key={i} x={x(Math.max(b.start, start))} y={M.top} height={plotH}
            width={Math.max(2, x(Math.min(b.end, end)) - x(Math.max(b.start, start)))} fill="var(--band)" />
        ))}
        {yTicks.map((v, i) => (
          <g key={i}>
            <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} stroke={i === 0 ? "var(--axis)" : "var(--grid)"} />
            <text x={M.left - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--muted)" className="num">
              {format(v)}
            </text>
          </g>
        ))}
        {tTicks.map((t) => (
          <text key={t} x={x(t)} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--muted)" className="num">
            {multiDay && new Date(t * 1000).getHours() === 0 ? fmtDayTime(t) : fmtTime(t)}
          </text>
        ))}
        {markers.map((m, i) =>
          m.t >= start && m.t <= end ? (
            <g key={i}>
              <line x1={x(m.t)} x2={x(m.t)} y1={M.top} y2={M.top + plotH} stroke="var(--marker)" strokeOpacity={0.55} />
              <path d={`M${x(m.t) - 4},${M.top - 1}L${x(m.t) + 4},${M.top - 1}L${x(m.t)},${M.top + 5}Z`} fill="var(--marker)" />
            </g>
          ) : null,
        )}
        {series.map((s, i) => (
          <g key={s.key}>
            {area && i === 0 && <path d={paths[i].fill} fill={s.color} fillOpacity={0.1} />}
            <path d={paths[i].d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          </g>
        ))}
        {ht !== null && (
          <g pointerEvents="none">
            <line x1={x(ht)} x2={x(ht)} y1={M.top} y2={M.top + plotH} stroke="var(--axis)" />
            {series.map((s) => {
              const v = s.values[hover!];
              return v == null ? null : (
                <circle key={s.key} cx={x(ht)} cy={y(v)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
              );
            })}
          </g>
        )}
        <rect x={M.left} y={0} width={Math.max(0, plotW)} height={height} fill="transparent"
          onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </svg>
      {ht !== null && (
        <div className="tooltip" style={{ top: 28, left: tipLeft ? undefined : x(ht) + 12, right: tipLeft ? width - x(ht) + 12 : undefined }}>
          <div className="t">{fmtWhen(ht)}{step > 60 ? ` · ${Math.round(step / 60)} min average` : ""}</div>
          {series.map((s) => (
            <div className="row" key={s.key}>
              <span className="dot" style={{ background: s.color }} />
              {s.label}
              <span className="v">{s.values[hover!] == null ? "–" : format(s.values[hover!]!)}</span>
            </div>
          ))}
          {inBand.map((b, i) => (
            <div className="mk" key={`b${i}`}>Incident: {b.label}</div>
          ))}
          {near.slice(0, 4).map((m, i) => (
            <div className="mk" key={`m${i}`}>{fmtTime(m.t)} · {m.label}</div>
          ))}
        </div>
      )}
    </div>
  );
}
