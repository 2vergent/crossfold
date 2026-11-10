import type { Change, Incident, Point } from "./api";
import type { Band, Marker } from "./components/TimeSeries";

export const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];

/** Values of one field across points, aligned to `times`. */
export function pick<T extends { t: number }>(points: T[], times: number[], get: (p: T) => number | null | undefined) {
  const byT = new Map(points.map((p) => [p.t, p]));
  return times.map((t) => {
    const p = byT.get(t);
    return p ? (get(p) ?? null) : null;
  });
}

export function timesOf(...lists: { t: number }[][]): number[] {
  return [...new Set(lists.flat().map((p) => p.t))].sort((a, b) => a - b);
}

export function incidentBands(incidents: Incident[], filter?: (i: Incident) => boolean): Band[] {
  return incidents
    .filter((i) => !filter || filter(i))
    .map((i) => ({ start: i.started_at, end: i.ended_at ?? i.last_symptom_at, label: i.root_summary }));
}

const MARKED = new Set(["deploy", "flag", "config"]);

export function changeMarkers(changes: Change[], filter?: (c: Change) => boolean): Marker[] {
  return changes
    .filter((c) => MARKED.has(c.kind) && (!filter || filter(c)))
    .map((c) => ({ t: c.ts, label: `${c.target}: ${c.summary}` }));
}

export type { Point };
