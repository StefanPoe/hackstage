import { BrandLockup, BrandSymbol } from "./Brand";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Notifications } from "./Notifications";
import {
  AtSign, BarChart3, Cctv, CheckCheck, FileText, GitCompareArrows, Handshake, LogOut, Menu, MonitorPlay, Moon, PanelLeftClose, PanelLeftOpen,
  Search, Settings, ShieldCheck, Store, Sun, Users, X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useStore } from "../data/store";
import { EVENTS } from "../data/mock";
import { alertsFor, SEASON_DAY, SEASON_DAYS } from "../lib/kpi";
import { cx, Toast } from "./ui";

const GROUPS = [
  {
    label: "Monitor",
    items: [
      { to: "/", label: "Overview", icon: BarChart3, end: true },
      { to: "/stands", label: "Stands", icon: Store },
      { to: "/stages", label: "Stages + Live", icon: MonitorPlay },
      { to: "/social", label: "Social media", icon: AtSign },
      { to: "/review", label: "Review", icon: CheckCheck, badge: "review" as const },
      { to: "/cameras", label: "Cameras", icon: Cctv },
    ],
  },
  {
    label: "Partnerships",
    items: [
      { to: "/partners", label: "Partners", icon: Users },
      { to: "/deals", label: "Deals", icon: Handshake },
      { to: "/compare", label: "Compare", icon: GitCompareArrows },
      { to: "/reports", label: "Reports", icon: FileText },
    ],
  },
];

/** The SponSURF symbol (wave in viewfinder brackets). */
function Mark({ size = 22 }: { size?: number }) {
  return <BrandSymbol size={size} className="text-ink" />;
}

function Logo() {
  return <BrandLockup size={24} />;
}

function SearchBox() {
  const { partners, deals } = useStore();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  // "/" jumps to search, like in most dev consoles.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t.closest("input, textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    return [
      ...partners.filter((p) => p.name.toLowerCase().includes(s)).map((p) => ({ to: `/partners/${p.id}`, label: p.name, kind: "Partner" })),
      ...deals.filter((d) => d.title.toLowerCase().includes(s)).map((d) => ({ to: `/deals/${d.id}`, label: d.title, kind: `Deal ${d.season}` })),
      ...EVENTS.filter((e) => e.name.toLowerCase().includes(s)).map((e) => ({ to: `/festivals/${e.id}`, label: e.name, kind: "Festival" })),
    ].slice(0, 8);
  }, [q, partners, deals]);

  return (
    <div className="relative w-full max-w-[340px]">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
      <input
        ref={inputRef}
        type="search"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        placeholder="Search partners, deals, festivals…"
        aria-label="Search"
        className="h-8 w-full rounded-md border border-line bg-surface pr-10 pl-8 text-[13px] placeholder:text-muted focus:border-accent focus:ring-[3px] focus:ring-accent/15 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-line bg-surface-2 px-1 font-mono text-[10.5px] text-muted">/</kbd>
      {open && results.length > 0 && (
        <ul className="absolute top-10 right-0 left-0 z-40 overflow-hidden rounded-lg border border-line bg-surface p-1 shadow-lift">
          {results.map((r) => (
            <li key={r.to}>
              <button
                type="button"
                onMouseDown={() => { navigate(r.to); setQ(""); setOpen(false); }}
                className="flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-ink/[0.05]"
              >
                <span className="truncate">{r.label}</span>
                <span className="shrink-0 font-mono text-[11px] text-muted">{r.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Shell() {
  const { queueCount, deals, demo, live, theme, toggleTheme, sidebarCollapsed, toggleSidebar } = useStore();
  const { user, isSponsor, hasToken, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const alertCount = live.alerts.length + (demo ? alertsFor(deals).length : 0);
  const sponsorTarget = user?.brand_id ? `/partners/${encodeURIComponent(user.brand_id)}` : "/partners";
  const showUserIdentity = Boolean(hasToken || (user && user.email !== "local@localhost"));
  const displayName = showUserIdentity && user ? user.email.split("@")[0] : "Alexandra B.";
  const displayRole = showUserIdentity && user
    ? user.role === "sponsor"
      ? "Sponsor Portal · Read-only"
      : user.email
    : "Head of partnerships";
  const displayInitials = showUserIdentity && user
    ? user.email.slice(0, 2).toUpperCase()
    : "AB";

  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // "[" toggles the sidebar on desktop, like in many editors.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t.closest("input, textarea, select, [contenteditable=true]")) return;
      toggleSidebar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidebar]);

  /** compact = collapsed desktop rail: icons only, labels as tooltips. */
  const sidebar = (compact: boolean) => {
    const item = (active: boolean) =>
      cx(
        "relative flex h-8 items-center rounded-md text-[13.5px] transition-colors",
        compact ? "w-8 justify-center" : "gap-2.5 px-2",
        active ? "bg-ink/[0.07] font-medium text-ink" : "text-ink/70 hover:bg-ink/[0.04] hover:text-ink",
      );
    const icon = "h-4 w-4 shrink-0";
    return (
      <div className={cx("flex h-full flex-col gap-4 py-3", compact ? "items-center px-2" : "px-3")}>
        <div className={cx("flex items-center", compact ? "flex-col gap-2" : "h-8 justify-between pl-1")}>
          <Link to={isSponsor ? sponsorTarget : "/"} aria-label="SponSURF overview">{compact ? <Mark size={24} /> : <Logo />}</Link>
          <button
            type="button"
            onClick={toggleSidebar}
            className={cx("hidden rounded-md p-1.5 text-muted hover:bg-ink/[0.06] hover:text-ink lg:block", compact && "mt-1")}
            aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!compact}
            title={compact ? "Expand sidebar  [" : "Collapse sidebar  ["}
          >
            {compact ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
          <button type="button" className="rounded-md p-1.5 lg:hidden" onClick={() => setMenuOpen(false)} aria-label="Close menu">
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav aria-label="Main" className={cx("flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto", compact ? "no-scrollbar -mx-2 items-center gap-2 px-2 pt-1.5" : "scroll-quiet gap-4")}>
          {isSponsor ? (
            <div className={cx("flex flex-col gap-px", compact && "items-center")}>
              {!compact && <span className="px-2 pb-1 text-[11.5px] font-medium text-muted">Sponsor Portal</span>}
              <NavLink
                to={sponsorTarget}
                title={compact ? "Brand Portal" : undefined}
                aria-label={compact ? "Brand Portal" : undefined}
                className={({ isActive }) => item(isActive)}
              >
                <ShieldCheck className={icon} strokeWidth={1.75} />
                {!compact && <span className="flex-1">Brand Portal</span>}
              </NavLink>
            </div>
          ) : (
            GROUPS.map((g, gi) => (
              <div key={g.label} className={cx("flex flex-col gap-px", compact && "items-center")}>
                {compact ? (
                  gi > 0 && <span className="mb-2 h-px w-5 bg-line" aria-hidden="true" />
                ) : (
                  <span className="px-2 pb-1 text-[11.5px] font-medium text-muted">{g.label}</span>
                )}
                {g.items.map((it) => {
                  const count = "badge" in it ? queueCount : it.to === "/" ? alertCount : 0;
                  const tone = "badge" in it ? "bg-accent text-on-accent" : "bg-danger text-white";
                  return (
                    <NavLink
                      key={it.to}
                      to={it.to}
                      end={"end" in it ? it.end : false}
                      title={compact ? `${it.label}${count ? ` (${count})` : ""}` : undefined}
                      aria-label={compact ? it.label : undefined}
                      className={({ isActive }) => item(isActive)}
                    >
                      <it.icon className={icon} strokeWidth={1.75} />
                      {!compact && <span className="flex-1">{it.label}</span>}
                      {count > 0 &&
                        (compact ? (
                          <span className={cx("absolute -top-1 -right-1.5 min-w-[16px] rounded-[4px] px-1 text-center font-mono text-[10px] leading-[16px] font-semibold tabular-nums", tone)}>{count}</span>
                        ) : "badge" in it ? (
                          <span className="rounded-[4px] bg-accent-soft px-1.5 font-mono text-[11px] leading-[18px] font-medium text-accent-strong tabular-nums">{count}</span>
                        ) : (
                          <span className="rounded-[4px] bg-danger/10 px-1.5 font-mono text-[11px] leading-[18px] font-medium text-danger tabular-nums">{count}</span>
                        ))}
                    </NavLink>
                  );
                })}
              </div>
            ))
          )}
        </nav>

        {!compact && (
          <div className="rounded-lg border border-line bg-surface px-2.5 py-2">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-[#7b1a7e] text-[10px] font-bold text-white">N</span>
              <div className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-[13px] font-medium">NIBIRU</span>
                <span className="truncate text-[11.5px] text-muted">Costinești · Season 2026</span>
              </div>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <div className="h-1 flex-1 rounded-full bg-ink/[0.08]">
                <div className="h-full rounded-full bg-hl" style={{ width: `${(SEASON_DAY / SEASON_DAYS) * 100}%` }} />
              </div>
              <span className="font-mono text-[10.5px] text-muted tabular-nums">Day {SEASON_DAY}/{SEASON_DAYS}</span>
            </div>
          </div>
        )}

        <div className={cx("flex flex-col gap-px border-t border-line pt-3", compact && "items-center")}>
          {!isSponsor && (
            <NavLink to="/setup" title={compact ? "Setup" : undefined} aria-label={compact ? "Setup" : undefined} className={({ isActive }) => item(isActive)}>
              <Settings className={icon} strokeWidth={1.75} /> {!compact && "Setup"}
            </NavLink>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            title={compact ? (theme === "dark" ? "Light theme" : "Dark theme") : undefined}
            aria-label={compact ? (theme === "dark" ? "Light theme" : "Dark theme") : undefined}
            className={cx(item(false), "text-left")}
          >
            {theme === "dark" ? <Sun className={icon} strokeWidth={1.75} /> : <Moon className={icon} strokeWidth={1.75} />}
            {!compact && (theme === "dark" ? "Light theme" : "Dark theme")}
          </button>
          {hasToken && (
            <button
              type="button"
              onClick={() => void logout()}
              title={compact ? "Sign out" : undefined}
              aria-label={compact ? "Sign out" : undefined}
              className={cx(item(false), "text-left text-danger/90 hover:text-danger")}
            >
              <LogOut className={icon} strokeWidth={1.75} />
              {!compact && "Sign out"}
            </button>
          )}
          <div className={cx("mt-2 flex items-center gap-2.5", compact ? "justify-center" : "px-2")} title={compact ? `${displayName}, ${displayRole}` : undefined}>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-accent to-hl text-[10px] font-semibold text-white">{displayInitials}</span>
            {!compact && (
              <div className="flex min-w-0 flex-col leading-tight">
                <span className="truncate text-[12.5px] font-medium">{displayName}</span>
                <span className="truncate text-[11.5px] text-muted">{displayRole}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-bg text-ink">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }} className="sr-only fixed top-2 left-2 z-[80] rounded-md bg-ink px-3 py-2 text-[13px] font-medium text-bg focus:not-sr-only">Skip to content</a>
      <aside
        className={cx(
          "fixed inset-y-0 left-0 z-30 hidden overflow-hidden border-r border-line bg-surface-2/60 transition-[width] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none lg:block",
          sidebarCollapsed ? "w-[56px]" : "w-[240px]",
        )}
      >
        {sidebar(sidebarCollapsed)}
      </aside>

      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="anim-fade absolute inset-0 bg-black/40" onClick={() => setMenuOpen(false)} />
          <aside className="anim-drawer absolute inset-y-0 left-0 w-[260px] overscroll-contain bg-bg shadow-lift">{sidebar(false)}</aside>
        </div>
      )}

      <div className={cx("transition-[padding] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none", sidebarCollapsed ? "lg:pl-[56px]" : "lg:pl-[240px]")}>
        <header className="sticky top-0 z-20 border-b border-line bg-bg/80 backdrop-blur-md">
          <div className="mx-auto flex h-12 max-w-[1320px] items-center gap-3 px-4 sm:px-6">
            <button type="button" className="rounded-md p-1.5 lg:hidden" onClick={() => setMenuOpen(true)} aria-label="Open menu">
              <Menu className="h-4 w-4" />
            </button>
            <span className="lg:hidden"><Logo /></span>
            {!isSponsor && <div className="hidden flex-1 md:block"><SearchBox /></div>}
            <div className="ml-auto flex items-center gap-2">
              {isSponsor && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-accent/30 bg-accent-soft px-2 py-1 text-[11.5px] font-medium text-accent-strong">
                  <ShieldCheck className="h-3.5 w-3.5" /> Read-only Sponsor Portal
                </span>
              )}
              <span className="hidden items-center gap-2 rounded-md border border-line bg-surface px-2 py-1 font-mono text-[11.5px] text-muted xl:inline-flex">
                <span className="relative flex h-1.5 w-1.5"><span className="absolute inset-0 animate-ping rounded-full bg-success/60 motion-reduce:hidden" /><span className="h-1.5 w-1.5 rounded-full bg-success" /></span>
                {demo ? <><span className="text-ink">Demo</span> Thu 06 Aug 2026 · 21:40</> : <span className="text-ink">{live.error ? "Updates paused" : "Pilot"}</span>}
              </span>
            </div>
          </div>
        </header>

        <main id="main" tabIndex={-1} className="mx-auto max-w-[1320px] px-4 pt-6 pb-24 outline-none sm:px-6">
          <div key={location.pathname} className="anim-page"><Outlet /></div>
        </main>
        {/* The deal builder has its own floating summary in that corner. */}
        {!isSponsor && location.pathname !== "/deals/new" && <Notifications />}
        {demo && <footer className="mx-auto max-w-[1320px] px-4 pb-10 text-[12px] text-muted sm:px-6">
          Prototype with demo data. Partner brands are the ones on the official NIBIRU map 2026; deals, contacts, fees and numbers are illustrative.
        </footer>}
      </div>
      <Toast />
    </div>
  );
}
