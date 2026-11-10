import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { RANGES, useApi, useMeta, useView, type Incident, type ViewWindow } from "../api";
import { fmtFull, fmtTime, tzName } from "../format";

const NAV: { group: string; items: { to: string; label: string; icon: string }[] }[] = [
  {
    group: "Health & Product",
    items: [
      { to: "/", label: "Overview", icon: "◎" },
      { to: "/features", label: "Features", icon: "❖" },
      { to: "/incidents", label: "Incidents", icon: "⚠" },
      { to: "/errors", label: "Errors", icon: "✕" },
      { to: "/downtime", label: "Downtime", icon: "⏱" },
      { to: "/changes", label: "Changes", icon: "⇪" },
    ],
  },
  {
    group: "Delivery",
    items: [
      { to: "/releases", label: "Releases", icon: "⎈" },
    ],
  },
  {
    group: "Review",
    items: [
      { to: "/monthly", label: "Monthly Summary", icon: "▤" },
      { to: "/efficiency", label: "Efficiency", icon: "⚡" },
    ],
  },
  {
    group: "Applications",
    items: [
      { to: "/services", label: "Services", icon: "◇" },
      { to: "/routes", label: "Routes", icon: "↦" },
    ],
  },
  {
    group: "Infrastructure",
    items: [
      { to: "/pods", label: "Pods", icon: "▢" },
      { to: "/nodes", label: "Nodes", icon: "▣" },
      { to: "/namespaces", label: "Namespaces", icon: "▤" },
    ],
  },
];

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="7" fill="var(--accent)" />
      <path d="M8 11h16M8 16h16M8 21h16" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M12 8l8 16" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

function useTheme() {
  const [theme, setTheme] = useState<string>(() => {
    try {
      return localStorage.getItem("crossfold.theme") ?? "auto";
    } catch {
      return "auto";
    }
  });
  useEffect(() => {
    if (theme === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("crossfold.theme", theme);
    } catch {
      /* storage may be unavailable; the choice still applies for this visit */
    }
  }, [theme]);
  return [theme, () => setTheme(theme === "auto" ? "dark" : theme === "dark" ? "light" : "auto")] as const;
}

function toLocalInput(t: number): string {
  const d = new Date(t * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function TimeControls() {
  const view = useView();
  const meta = useMeta();
  const [theme, cycleTheme] = useTheme();
  const clusters = meta.data?.clusters ?? [];
  const first = meta.data?.data.first ?? undefined;
  const now = Math.floor(Date.now() / 1000);
  return (
    <div className="topbar">
      <select className="control" aria-label="Cluster" value={view.cluster ?? clusters.find((c) => c.environment === "production")?.name ?? ""}
        onChange={(e) => view.set({ cluster: e.target.value })}>
        {clusters.map((c) => (
          <option key={c.name} value={c.name}>{c.name}{c.environment ? ` · ${c.environment}` : ""}</option>
        ))}
      </select>
      <div className="seg" role="group" aria-label="Time range">
        {RANGES.map((r) => (
          <button key={r.label} className={view.range === r.seconds ? "on" : ""} onClick={() => view.set({ range: r.seconds })}>
            {r.label}
          </button>
        ))}
      </div>
      <label className="control" title="Read the whole system as it was at this moment">
        <span className="muted">As of</span>
        <input type="datetime-local" aria-label="Time travel" style={{ border: 0, background: "none", outline: "none" }}
          min={first ? toLocalInput(first) : undefined} max={toLocalInput(now)}
          value={view.at ? toLocalInput(view.at) : ""}
          onChange={(e) => {
            const t = Math.floor(new Date(e.target.value).getTime() / 1000);
            if (Number.isFinite(t)) view.set({ at: t < now - 120 ? t : null });
          }} />
      </label>
      {view.at ? (
        <button className="control primary" onClick={() => view.set({ at: null })}>Back to live</button>
      ) : (
        <span className="fresh"><span className="dot live" />Live</span>
      )}
      <span className="spacer" />
      <span className="fresh" title="Times are shown in your browser's time zone">{tzName}</span>
      <button className="control" onClick={cycleTheme} aria-label="Change theme" title={`Theme: ${theme}`}>
        {theme === "dark" ? "☾" : theme === "light" ? "☀" : "◐"}
      </button>
    </div>
  );
}

function TravelBanner() {
  const view = useView();
  if (!view.at) return null;
  const shift = (s: number) => view.set({ at: Math.min(view.at! + s, Math.floor(Date.now() / 1000) - 60) });
  return (
    <div className="travel-banner">
      <strong>Time travel</strong>
      <span className="secondary">Every page shows the system as it was at {fmtFull(view.at)}.</span>
      <span className="spacer" style={{ flex: 1 }} />
      <button className="control" onClick={() => shift(-view.range)}>← {RANGES.find((r) => r.seconds === view.range)?.label ?? "back"}</button>
      <button className="control" onClick={() => shift(view.range)}>{RANGES.find((r) => r.seconds === view.range)?.label ?? "forward"} →</button>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const view = useView();
  const location = useLocation();
  const open = useApi<{ window: ViewWindow; incidents: Incident[] }>("/incidents");
  const openCount = open.data?.incidents.filter((i) => i.status === "open").length ?? 0;
  useEffect(() => window.scrollTo(0, 0), [location.pathname]);
  return (
    <div className="shell">
      <aside className="sidebar">
        <NavLink to={`/${view.keep}`} className="brand"><Logo />Crossfold</NavLink>
        {NAV.map((g) => (
          <nav className="nav-group" key={g.group} aria-label={g.group}>
            <div className="nav-label">{g.group}</div>
            {g.items.map((it) => (
              <NavLink key={it.to} to={`${it.to}${view.keep}`} end={it.to === "/"}
                className={({ isActive }) => `nav-item${isActive ? " active" : ""}`}>
                <span aria-hidden style={{ width: 16, textAlign: "center" }}>{it.icon}</span>
                {it.label}
                {it.to === "/incidents" && openCount > 0 && <span className="count">{openCount}</span>}
              </NavLink>
            ))}
          </nav>
        ))}
        <div className="sidebar-foot">
          {open.data ? `Data through ${fmtTime(open.data.window.at)}` : ""}
        </div>
      </aside>
      <div className="main">
        <TimeControls />
        <TravelBanner />
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
