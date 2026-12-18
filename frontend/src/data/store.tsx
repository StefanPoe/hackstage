import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DEALS, PARTNERS, REVIEW_ITEMS } from "./mock";
import { SOCIAL_POSTS, type SocialPost } from "./media";
import type { Deal, DealStatus, Id, Partner, ReviewItem, Tier } from "./types";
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
  addPartner: (p: Partner) => void;
  saveDeal: (d: Deal) => void;
  setDealStatus: (id: Id, s: DealStatus, note?: string) => void;
  setDealTier: (id: Id, tier: Tier) => void;
  markPaid: (dealId: Id, paymentId: Id) => void;
  resolveReview: (id: Id, verdict: "yes" | "no" | Id) => void;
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
  const [data, setData] = useState<Persisted>(load);
  const [scope, setScope] = useState<Scope>("season");
  const [toast, setToast] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sponsurf-proto-sidebar") === "collapsed";
    } catch {
      return false;
    }
  });
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light",
  );

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch {
      // storage full or blocked: the demo still works for this visit
    }
  }, [data]);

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

  const today = "2026-08-06";

  const store = useMemo<Store>(
    () => ({
      ...data,
      scope,
      setScope,
      theme,
      toggleTheme: () => setTheme((t) => (t === "dark" ? "light" : "dark")),
      sidebarCollapsed,
      toggleSidebar: () => setSidebarCollapsed((c) => !c),
      toast,
      notify,
      partner: (id) => data.partners.find((p) => p.id === id)!,
      deal: (id) => data.deals.find((x) => x.id === id),
      addPartner: (p) => setData((s) => ({ ...s, partners: [...s.partners, p] })),
      saveDeal: (deal) =>
        setData((s) => ({
          ...s,
          deals: s.deals.some((x) => x.id === deal.id)
            ? s.deals.map((x) => (x.id === deal.id ? deal : x))
            : [deal, ...s.deals],
        })),
      setDealStatus: (id, status, note) =>
        setData((s) => ({
          ...s,
          deals: s.deals.map((x) =>
            x.id === id
              ? { ...x, status, activity: [{ at: today, who: "You", text: note ?? `Moved to ${status}.` }, ...x.activity] }
              : x,
          ),
        })),
      setDealTier: (id, tier) =>
        setData((s) => ({
          ...s,
          deals: s.deals.map((x) =>
            x.id === id && x.tier !== tier
              ? { ...x, tier, activity: [{ at: today, who: "You", text: `Tier changed to ${tier[0].toUpperCase()}${tier.slice(1)}.` }, ...x.activity] }
              : x,
          ),
        })),
      markPaid: (dealId, paymentId) =>
        setData((s) => ({
          ...s,
          deals: s.deals.map((x) =>
            x.id === dealId
              ? {
                  ...x,
                  payments: x.payments.map((p) => (p.id === paymentId ? { ...p, paid: true } : p)),
                  activity: [{ at: today, who: "You", text: "Payment marked as received." }, ...x.activity],
                }
              : x,
          ),
        })),
      resolveReview: (id, verdict) =>
        setData((s) => ({
          ...s,
          review: s.review.filter((r) => r.id !== id),
          reviewed: {
            accepted: s.reviewed.accepted + (verdict === "no" ? 0 : 1),
            rejected: s.reviewed.rejected + (verdict === "no" ? 1 : 0),
          },
        })),
      pendingPosts: SOCIAL_POSTS.filter((p) => p.status === "To review" && !data.postVerdicts?.[p.id]),
      queueCount: data.review.length + SOCIAL_POSTS.filter((p) => p.status === "To review" && !data.postVerdicts?.[p.id]).length,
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
    }),
    [data, scope, theme, sidebarCollapsed, toast, notify],
  );

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
