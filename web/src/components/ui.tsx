import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, type Incident } from "../api";

export function Card({ title, right, children, pad = true }: { title?: ReactNode; right?: ReactNode; children: ReactNode;
  pad?: boolean }) {
  return (
    <section className="card">
      {(title || right) && (
        <div className="card-head">
          {typeof title === "string" ? <h2>{title}</h2> : title}
          {right && <div className="right">{right}</div>}
        </div>
      )}
      <div className={pad ? "card-body" : undefined} style={pad ? undefined : { paddingTop: 8 }}>{children}</div>
    </section>
  );
}

export function StatTile({ label, value, delta, tone }: { label: string; value: ReactNode; delta?: ReactNode;
  tone?: "good" | "bad" }) {
  return (
    <div className="card tile">
      <div className="label">{label}</div>
      <div className="value num">{value}</div>
      {delta && <div className={`delta ${tone ?? ""}`}>{delta}</div>}
    </div>
  );
}

const SEVERITY: Record<string, { color: string; label: string }> = {
  critical: { color: "var(--critical)", label: "Critical" },
  major: { color: "var(--serious)", label: "Major" },
  minor: { color: "var(--warning)", label: "Minor" },
};

export function Severity({ level }: { level: Incident["severity"] }) {
  const s = SEVERITY[level] ?? SEVERITY.minor;
  return (
    <span className={`badge ${level}`}>
      <span className="dot" style={{ background: s.color }} />
      {s.label}
    </span>
  );
}

export function StatusBadge({ open }: { open: boolean }) {
  return (
    <span className="badge">
      <span className="dot" style={{ background: open ? "var(--critical)" : "var(--good)" }} />
      {open ? "Ongoing" : "Resolved"}
    </span>
  );
}

export function Readiness({ ready, desired }: { ready: number; desired: number }) {
  const ok = ready >= desired;
  return (
    <span className="num" title={ok ? "All replicas ready" : "Some replicas are not ready"}>
      <span className="dot" style={{ background: ok ? "var(--good)" : ready === 0 ? "var(--critical)" : "var(--warning)",
        marginRight: 6 }} />
      {ready}/{desired}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Loading({ height = 120 }: { height?: number }) {
  return <div className="skeleton" style={{ height }} />;
}

export function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof ApiError ? error.message : "Something went wrong loading this view.";
  return <div className="error-box">{msg}</div>;
}

export function Sparkline({ values, width = 96, height = 24 }: { values: (number | null)[]; width?: number;
  height?: number }) {
  const pts = values.map((v, i) => [i, v ?? 0] as const);
  const max = Math.max(1e-9, ...pts.map(([, v]) => v));
  if (pts.length < 2) return <svg width={width} height={height} />;
  const d = pts
    .map(([i, v], k) => `${k ? "L" : "M"}${(i / (pts.length - 1)) * (width - 2) + 1},${height - 2 - (v / max) * (height - 4)}`)
    .join("");
  return (
    <svg width={width} height={height} aria-hidden>
      <path d={d} fill="none" stroke="var(--series-1)" strokeOpacity={0.75} strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}

export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  sort?: (row: T) => number | string | null;
  align?: "r";
  wrap?: boolean;
}

/** Sortable table; rows navigate to `href(row)` when given. */
export function DataTable<T>({ rows, columns, rowKey, href, initialSort, empty = "Nothing here for this window." }: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  href?: (row: T) => string | undefined;
  initialSort?: { key: string; desc: boolean };
  empty?: string;
}) {
  const navigate = useNavigate();
  const [sort, setSort] = useState(initialSort);
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort?.key);
    if (!col?.sort) return rows;
    const get = col.sort;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va == null) return 1;
      if (vb == null) return -1;
      const c = va < vb ? -1 : va > vb ? 1 : 0;
      return sort!.desc ? -c : c;
    });
  }, [rows, columns, sort]);

  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={`${c.align ?? ""} ${c.sort ? "sortable" : ""}`}
                onClick={() => c.sort && setSort({ key: c.key, desc: sort?.key === c.key ? !sort.desc : true })}
                aria-sort={sort?.key === c.key ? (sort.desc ? "descending" : "ascending") : undefined}>
                {c.label}
                {sort?.key === c.key ? (sort.desc ? " ↓" : " ↑") : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const to = href?.(row);
            return (
            <tr key={rowKey(row)} className={to ? "clickable" : undefined} onClick={to ? () => navigate(to) : undefined}>
              {columns.map((c) => (
                <td key={c.key} className={`${c.align ?? ""} ${c.wrap ? "wrap" : ""}`}>{c.render(row)}</td>
              ))}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const KIND_GLYPH: Record<string, string> = {
  deploy: "⇪",
  flag: "⚑",
  config: "⚙",
  warning: "!",
  node: "▣",
  dependency: "⇄",
  change: "⚑",
  oom: "◔",
  traffic: "≋",
  retries: "↻",
  unknown: "?",
};

export function KindIcon({ kind }: { kind: string }) {
  return <span className="kind-icon" aria-hidden>{KIND_GLYPH[kind] ?? "•"}</span>;
}

export const ROOT_LABEL: Record<string, string> = {
  deploy: "Deploy",
  dependency: "Dependency",
  node: "Node",
  change: "Change",
  oom: "Memory",
  traffic: "Traffic",
  retries: "Retries",
  unknown: "Unexplained",
};
