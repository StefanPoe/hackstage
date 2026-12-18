import { useSyncExternalStore } from "react";

/**
 * Viewer preferences: interface language and the currency money is shown in.
 * All amounts in the demo data are stored in EUR; RON is only a display conversion.
 * Kept in localStorage so the choice survives a reload.
 */
export type Lang = "en" | "ro";
export type Currency = "EUR" | "RON";

/** BNR reference rate, mid-December 2026 (1 EUR = 5.35 RON). Fixed for the demo. */
export const RON_PER_EUR = 5.35;

const KEY = "sponsurf-proto-prefs";
type Prefs = { lang: Lang; currency: Currency };

function load(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { lang: p.lang === "ro" ? "ro" : "en", currency: p.currency === "RON" ? "RON" : "EUR" };
  } catch {
    return { lang: "en", currency: "EUR" };
  }
}

let prefs: Prefs = load();
const listeners = new Set<() => void>();

export const getPrefs = () => prefs;

export function setPrefs(next: Partial<Prefs>) {
  prefs = { ...prefs, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* storage may be blocked; the choice then lasts until reload */
  }
  document.documentElement.lang = prefs.lang;
  listeners.forEach((l) => l());
}

export function usePrefs() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
  );
}

/** EUR amount → amount in the chosen currency. */
export const toShown = (eur: number) => (prefs.currency === "RON" ? eur * RON_PER_EUR : eur);
/** Amount typed in the chosen currency → EUR for storage. */
export const fromShown = (v: number) => (prefs.currency === "RON" ? v / RON_PER_EUR : v);
export const numLocale = () => (prefs.lang === "ro" ? "ro-RO" : "en-US");

document.documentElement.lang = prefs.lang;
