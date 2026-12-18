import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DEALS, PARTNERS, REVIEW_ITEMS } from "./mock";
import { SOCIAL_POSTS, type SocialPost } from "./media";
import type { Deal, DealStatus, Id, Partner, ReviewItem, Tier } from "./types";
import { useAuth } from "../context/AuthContext";
import { asDeals, asPartner, asReview, brandPayload, request } from "./backend";
import { useLiveData } from "./useLiveData";
import type { Scope } from "../lib/kpi";

// Demo state lives in the browser (localStorage), so changes survive a reload.
const KEY = "sponsurf-proto-v4";

interface Persisted {
  deals: Deal[];
  partners: Partner[];
  review: ReviewItem[];
  reviewed: { accepted: number; rejected: number };
  sentReports: string[];
  /** Answers given in Review for social posts the AI was not sure about. */
  postVerdicts: Record<string, "Counted" | "Not counted">;
}

const initial = (): Persisted => ({
  deals: structuredClone(DEALS),
  partners: structuredClone(PARTNERS),
  review: structuredClone(REVIEW_ITEMS),
  reviewed: { accepted: 41, rejected: 9 },
  sentReports: ["d-redbull-26:bp", "d-oppo-26:bp", "d-emag-26:bp", "d-ursus-26:bp"],
  postVerdicts: {},
});

function load(): Persisted {
  try {
    // Older demo data used fictional brands; drop it.
    ["sponsurf-proto-v1", "sponsurf-proto-v2", "sponsurf-proto-v3"].forEach((k) => localStorage.removeItem(k));
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Persisted;
  } catch {
    // ignore broken storage
  }
  return initial();
}

interface Store extends Persisted {
  scope: Scope;
  setScope: (s: Scope) => void;
  theme: "light" | "dark";
  toggleTheme: () => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  toast: string | null;
  notify: (msg: string) => void;
  partner: (id: Id) => Partner;
  deal: (id: Id) => Deal | undefined;
  live: ReturnType<typeof useLiveData>;
  demo: boolean;
  saving: boolean;
  saveDeal: (d: Deal, p: Partner) => Promise<boolean>;
  createPartner: (name: string, category: string) => Promise<boolean>;
  renamePartner: (p: Partner, name: string) => Promise<boolean>;
  deletePartner: (id: Id) => Promise<boolean>;
  deleteDeal: (d: Deal) => Promise<boolean>;
  setDealStatus: (id: Id, s: DealStatus, note?: string) => void;
  setDealTier: (id: Id, tier: Tier) => void;
  markPaid: (dealId: Id, paymentId: Id) => void;
  resolveReview: (id: Id, verdict: "yes" | "no" | Id) => Promise<boolean>;
  /** Social posts still waiting for a yes or no in Review. */
  pendingPosts: SocialPost[];
  /** Camera detections + social posts waiting in Review. */
  queueCount: number;
  postStatus: (p: SocialPost) => SocialPost["status"];
  resolvePost: (id: string, verdict: "yes" | "no") => void;
  sendReport: (key: string) => void;
  reset: () => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const { isSponsor } = useAuth();
  const live = useLiveData();
  const snapshot = live.snapshot;
  const demo = !isSponsor && !!snapshot && !snapshot.brands.length;
  const [sample, setData] = useState<Persisted>(load);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const data = useMemo<Persisted>(() => demo ? sample : ({
    partners: snapshot?.brands.map(asPartner) ?? [],
    deals: snapshot?.brands.flatMap(asDeals) ?? [],
    review: snapshot?.queue.map(asReview) ?? [],
    reviewed: { accepted: snapshot?.learning?.accepted_count ?? 0, rejected: snapshot?.learning?.denied_count ?? 0 },
    sentReports: [], postVerdicts: {},
  }), [snapshot, sample, demo]);
  const [scope, setScope] = useState<Scope>("season");
  const [toast, setToast] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sponsurf-proto-sidebar") === "collapsed";
    } catch {
      return false;
    }
  });
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("sponsurf-proto-theme") === "light" ? "light" : "dark";
    } catch {
      return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    }
  });

  useEffect(() => {
    try {
      if (demo) localStorage.setItem(KEY, JSON.stringify(sample));
    } catch {
      // storage full or blocked: the demo still works for this visit
    }
  }, [demo, sample]);

  useEffect(() => {
    if (theme === "dark") document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    try {
      localStorage.setItem("sponsurf-proto-theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem("sponsurf-proto-sidebar", sidebarCollapsed ? "collapsed" : "open");
    } catch {
      /* ignore */
    }
  }, [sidebarCollapsed]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 3200);
  }, []);

  async function mutate(action: () => Promise<unknown>) {
    if (isSponsor || writing.current || !snapshot) return false;
    writing.current = true;
    setSaving(true);
    try {
      await action();
      await live.refresh();
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not save changes");
      return false;
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  const brandPath = (id: string) => "/api/status/brands/" + encodeURIComponent(id);
  const saveDeal = (deal: Deal, p: Partner) => {
    const existing = snapshot?.brands.find(b => b.id === p.id);
    // A legacy brand without obligations has no contract to retain on first save.
    const rest = existing?.nibiru || existing?.obligations.length
      ? data.deals.filter(d => d.partnerId === p.id && d.id !== deal.id) : [];
    const payload = brandPayload(p, [deal, ...rest]);
    return mutate(() => existing ? request(brandPath(p.id), "PATCH", payload)
      : request("/api/status/brands", "POST", payload));
  };
  async function changeDeal(id: string, changes: Partial<Deal>, text: string) {
    const current = data.deals.find(d => d.id === id);
    const p = data.partners.find(p => p.id === current?.partnerId);
    if (!current || !p) return;
    const activity = [{ at: new Date().toISOString().slice(0, 10), who: "You", text }, ...current.activity];
    const updated = { ...current, ...changes, activity };
    if (demo) {
      setData(s => ({ ...s, deals: s.deals.map(d => d.id === id ? updated : d) }));
    } else if (!await saveDeal(updated, p)) return;
    notify(text);
  }

  if (!snapshot) return (
    <div className="grid min-h-screen place-content-center gap-3 bg-bg text-sm text-ink">
      {live.error ? <><span>{live.error}</span><button onClick={live.refresh}>Retry</button></> : "Loading NIBIRU…"}
    </div>
  );

  const pendingPosts = demo ? SOCIAL_POSTS.filter(p => p.status === "To review" && !data.postVerdicts?.[p.id]) : [];
  const store: Store = {
      ...data, demo, live, saving,
      scope, setScope, theme,
      toggleTheme: () => setTheme(t => t === "dark" ? "light" : "dark"),
      sidebarCollapsed,
      toggleSidebar: () => setSidebarCollapsed(c => !c),
      toast, notify,
      partner: id => data.partners.find(p => p.id === id)
        ?? (!isSponsor ? data.partners.find(p => p.artworkId === id) ?? PARTNERS.find(p => p.id === id) : undefined)
        ?? { id, name: "Unknown partner", initials: "?", category: "", color: "#303033", contact: { name: "", role: "", email: "" }, since: 2026 },
      deal: id => data.deals.find(d => d.id === id),
      saveDeal,
      createPartner: (name, category) => mutate(() => request("/api/status/brands", "POST", {
        name, nibiru: { category, since: new Date().getFullYear(), deals: [], contact: { name: "", role: "", email: "" } },
      })),
      renamePartner: (p, name) => mutate(() => request(brandPath(p.id), "PATCH", { name })),
      deletePartner: id => mutate(() => request(brandPath(id), "DELETE")),
      deleteDeal: d => mutate(() => request(brandPath(d.partnerId), "PATCH",
        brandPayload(data.partners.find(p => p.id === d.partnerId)!, data.deals.filter(x => x.partnerId === d.partnerId && x.id !== d.id)))),
      setDealStatus: (id, status, note) => changeDeal(id, { status }, note ?? "Moved to " + status),
      setDealTier: (id, tier) => changeDeal(id, { tier }, "Tier changed to " + tier),
      markPaid: (id, paymentId) => changeDeal(id, {
        payments: data.deals.find(d => d.id === id)!.payments.map(p => p.id === paymentId ? { ...p, paid: true } : p),
      }, "Payment marked as received"),
      resolveReview: async (id, verdict) => {
        if (!demo) {
          const path = "/api/learning/reviews/" + encodeURIComponent(id);
          return mutate(() => verdict === "no" ? request(path + "/deny", "POST")
            : request(path + "/approve", "POST", verdict === "yes" ? {} : { brand_id: verdict }));
        }
        setData(s => ({ ...s, review: s.review.filter(r => r.id !== id), reviewed: {
          accepted: s.reviewed.accepted + Number(verdict !== "no"),
          rejected: s.reviewed.rejected + Number(verdict === "no"),
        }}));
        return true;
      },
      pendingPosts, queueCount: (snapshot.learning?.pending_count ?? data.review.length) + pendingPosts.length,
      postStatus: (p) => data.postVerdicts?.[p.id] ?? p.status,
      resolvePost: (id, verdict) =>
        setData((s) => ({
          ...s,
          postVerdicts: { ...s.postVerdicts, [id]: verdict === "no" ? "Not counted" : "Counted" },
          reviewed: {
            accepted: s.reviewed.accepted + (verdict === "no" ? 0 : 1),
            rejected: s.reviewed.rejected + (verdict === "no" ? 1 : 0),
          },
        })),
      sendReport: (key) => setData((s) => ({ ...s, sentReports: [...new Set([...s.sentReports, key])] })),
      reset: () => {
        setData(initial());
        setScope("season");
      },
  };

  return <Ctx.Provider value={store}>
    {live.error && <div role="alert" className="bg-warning/10 p-2 text-center text-sm">Updates paused · {live.error} <button onClick={live.refresh}>Retry</button></div>}
    {children}
  </Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
