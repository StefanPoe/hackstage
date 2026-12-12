import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { Camera, LayoutGrid, ShieldCheck } from "lucide-react";
import type { SystemLinkState } from "../hooks/useSystemLink";

interface LayoutProps {
  system: SystemLinkState;
}

const NAV_ITEMS = [
  {
    to: "/",
    label: "Main Dash",
    code: "00",
    icon: LayoutGrid,
    activeBar: "bg-zinc-200",
    iconActive: "text-zinc-100",
  },
  {
    to: "/cv",
    label: "Computer Vision",
    code: "01",
    icon: Camera,
    activeBar: "bg-sky-400",
    iconActive: "text-sky-400",
  },
  {
    to: "/status",
    label: "Status",
    code: "02",
    icon: ShieldCheck,
    activeBar: "bg-emerald-400",
    iconActive: "text-emerald-400",
  },
];

function routeBreadcrumb(pathname: string) {
  if (pathname.startsWith("/cv")) return "computer-vision";
  if (pathname.startsWith("/status")) return "status";
  return "main-dash";
}

export function Layout({ system }: LayoutProps) {
  const location = useLocation();
  const crumb = routeBreadcrumb(location.pathname);
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }),
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="flex min-h-screen bg-[#09090B] text-zinc-100">
      {/* Left Navigation Rail */}
      <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col border-r border-zinc-800/90 bg-[#0D0D10]">
        {/* Brand Header */}
        <div className="flex h-12 items-center justify-between border-b border-zinc-800/90 px-4">
          <div className="flex items-center gap-2.5">
            <div className="chrome-mark flex h-6 w-6 items-center justify-center rounded font-mono text-[11px] font-bold text-zinc-950">
              H
            </div>
            <span className="text-[13px] font-semibold tracking-wider text-zinc-100">
              HACKSTAGE
            </span>
          </div>
          <span className="rounded border border-zinc-800 bg-zinc-900/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            0.1
          </span>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-2.5 py-3">
          <div className="mb-2 px-2 font-mono text-[10px] font-medium uppercase tracking-widest text-zinc-500">
            Navigation
          </div>
          <div className="space-y-0.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  className={({ isActive }) =>
                    [
                      "group relative flex items-center justify-between rounded-md px-2.5 py-2 text-[13px] transition-colors",
                      isActive
                        ? "bg-zinc-800/85 font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                        : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200",
                    ].join(" ")
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span
                          className={`absolute inset-y-1.5 left-0 w-0.5 rounded-r ${item.activeBar}`}
                        />
                      )}
                      <span className="flex items-center gap-2.5">
                        <Icon
                          className={`h-4 w-4 ${
                            isActive
                              ? item.iconActive
                              : "text-zinc-500 group-hover:text-zinc-300"
                          }`}
                        />
                        {item.label}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-600">
                        {item.code}
                      </span>
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        </nav>

        {/* Compact System Link Footer */}
        <div className="border-t border-zinc-800/90 p-3">
          <div className="rounded-md border border-zinc-800 bg-[#111114] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                Backend Link
              </span>
              <span className="font-mono text-[10px] text-zinc-600">:8000</span>
            </div>
            <div className="space-y-1.5 font-mono text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">REST API</span>
                <span className="flex items-center gap-1.5 text-zinc-200">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      system.apiOnline ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                  />
                  {system.apiOnline ? "UP" : "DOWN"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">WebSocket</span>
                <span className="flex items-center gap-1.5 text-zinc-200">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      system.wsOnline ? "bg-sky-400" : "bg-zinc-600"
                    }`}
                  />
                  {system.wsOnline ? "LIVE" : "WAIT"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center justify-between border-b border-zinc-800/90 bg-[#09090B]/95 px-6 backdrop-blur">
          <div className="flex items-center gap-2 font-mono text-xs">
            <span className="text-zinc-500">hackstage</span>
            <span className="text-zinc-700">/</span>
            <span className="font-medium text-zinc-100">{crumb}</span>
          </div>

          <div className="flex items-center gap-4 font-mono text-[11px]">
            <div className="flex items-center gap-2 text-zinc-300">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  system.apiOnline && system.wsOnline
                    ? "bg-emerald-400"
                    : "bg-amber-400"
                }`}
              />
              <span>
                {system.apiOnline && system.wsOnline ? "SYNCED" : "CONNECTING"}
              </span>
            </div>
            <div className="h-3.5 w-px bg-zinc-800" />
            <span className="text-zinc-300 tabular-nums">{clock}</span>
          </div>
        </header>

        <main className="flex-1 p-6">
          <div className="mx-auto max-w-6xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
