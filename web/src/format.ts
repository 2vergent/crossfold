const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const dayTimeFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const fullFmt = new Intl.DateTimeFormat(undefined, {
  weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

export const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function fmtTime(t: number): string {
  return timeFmt.format(t * 1000);
}

export function fmtDayTime(t: number): string {
  return dayTimeFmt.format(t * 1000);
}

export function fmtFull(t: number): string {
  return fullFmt.format(t * 1000);
}

/** Time label that adds the date only when the moment is not today. */
export function fmtWhen(t: number, now = Date.now() / 1000): string {
  const d = new Date(t * 1000);
  const n = new Date(now * 1000);
  return d.toDateString() === n.toDateString() ? fmtTime(t) : fmtDayTime(t);
}

export function fmtAgo(t: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - t);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function fmtDuration(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

export function fmtNum(v: number | null | undefined, digits = 1): string {
  if (v == null) return "–";
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
  if (a >= 100) return Math.round(v).toLocaleString();
  return v.toFixed(a < 10 ? digits : 0);
}

export function fmtRps(v: number | null | undefined): string {
  return v == null ? "–" : `${fmtNum(v, v < 1 ? 2 : 1)}/s`;
}

export function fmtPct(v: number | null | undefined): string {
  if (v == null) return "–";
  const p = v * 100;
  if (p === 0) return "0 %";
  if (p < 0.1) return "<0.1 %";
  return `${p < 10 ? p.toFixed(1) : Math.round(p)} %`;
}

export function fmtMs(v: number | null | undefined): string {
  if (v == null) return "–";
  if (v >= 10000) return `${(v / 1000).toFixed(0)} s`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)} s`;
  if (v >= 10) return `${Math.round(v)} ms`;
  return `${v.toFixed(1)} ms`;
}

export function fmtCpu(m: number | null | undefined): string {
  if (m == null) return "–";
  return m >= 1000 ? `${(m / 1000).toFixed(2)} cores` : `${Math.round(m)}m`;
}

export function fmtMem(mi: number | null | undefined): string {
  if (mi == null) return "–";
  return mi >= 1024 ? `${(mi / 1024).toFixed(1)} GiB` : `${Math.round(mi)} MiB`;
}

/** Signed change against a reference, as a short phrase. */
export function fmtChange(now: number | null | undefined, then: number | null | undefined): string | null {
  if (now == null || then == null || then === 0) return null;
  const r = now / then - 1;
  if (Math.abs(r) < 0.02) return "about the same";
  return `${r > 0 ? "+" : "−"}${Math.round(Math.abs(r) * 100)} %`;
}
