import { getPrefs } from "./prefs";
import { RO } from "./i18n-ro";

/**
 * Romanian interface for the prototype, done as a light translation layer:
 * the pages are written in English, and when Romanian is chosen every text on
 * screen (and placeholders, tooltips, labels) is looked up in the RO table.
 *
 * Numbers are taken out before the lookup, so "Day 30 of 55" matches the entry
 * "Day {0} of {1}" and comes back as "Ziua 30 din 55".
 * Brand, festival and people names are not in the table, so they stay as they are.
 *
 * This is a shortcut for the demo. A real app would use t("key") calls in the code.
 */

// A number, or a Romanian short date such as "8 iul." (dates are already formatted in Romanian).
const NUM = /\d+(?:[.,]\d+)*(?:\s(?:ian\.|feb\.|mar\.|apr\.|mai|iun\.|iul\.|aug\.|sept\.|oct\.|nov\.|dec\.))?/g;

/** "Day 30 of 55" → { key: "Day {0} of {1}", nums: ["30", "55"] } */
function split(text: string) {
  const nums: string[] = [];
  const key = text.replace(NUM, (m) => `{${nums.push(m) - 1}}`);
  return { key, nums };
}

/** Entries with {s} or {t} match any text there, e.g. "Show {s} on the map". Built once. */
let wild: { re: RegExp; ro: string }[] | null = null;
function wildcards() {
  if (wild) return wild;
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  wild = Object.entries(RO)
    .filter(([k]) => k.includes("{s}"))
    .map(([k, ro]) => ({ re: new RegExp("^" + esc(k).replace("\\{s\\}", "(?<s>.+?)").replace("\\{t\\}", "(?<t>.+?)") + "$"), ro }));
  return wild;
}

/**
 * Looks up a piece of a longer text. Its numbers are renumbered from {0} first,
 * so "People who stayed {1} seconds…" finds the entry "People who stayed {0} seconds…".
 */
function lookupPart(part: string, depth: number): string | undefined {
  const idx: string[] = [];
  const local = part.replace(/\{(\d+)\}/g, (_, i) => `{${idx.push(i) - 1}}`);
  const ro = lookup(local, depth);
  return ro?.replace(/\{(\d+)\}/g, (_, i) => `{${idx[Number(i)] ?? i}}`);
}

/** Looks up one piece of text (numbers already taken out). */
function lookup(key: string, depth = 0): string | undefined {
  if (RO[key] !== undefined) return RO[key];
  for (const w of wildcards()) {
    const m = key.match(w.re);
    if (m) return w.ro.replace("{s}", m.groups?.s ?? "").replace("{t}", m.groups?.t ?? "");
  }
  if (depth > 2) return undefined;
  // "Pitch A · Ursus Cooler · Promenada": translate each part on its own.
  if (key.includes(" · ")) {
    const parts = key.split(" · ").map((x) => lookupPart(x, depth + 1) ?? x);
    const joined = parts.join(" · ");
    return joined === key ? undefined : joined;
  }
  // "Lidl: Official retail partner {0}": keep the name, translate the rest.
  const c = key.indexOf(": ");
  if (c > 0) {
    const rest = lookupPart(key.slice(c + 2), depth + 1);
    if (rest !== undefined) return key.slice(0, c + 2) + rest;
  }
  // "Stand A1 · Arena Plaza. People who stayed 15 seconds…": one sentence at a time.
  const dot = key.indexOf(". ");
  if (dot > 0) {
    const a = lookupPart(key.slice(0, dot), depth + 1);
    const b = lookupPart(key.slice(dot + 2), depth + 1);
    if (a !== undefined || b !== undefined) return `${a ?? key.slice(0, dot)}. ${b ?? key.slice(dot + 2)}`;
  }
  // "Red Bull Stand visitors": a brand name in front of a known label.
  for (let i = key.indexOf(" "); i > 0; i = key.indexOf(" ", i + 1)) {
    const tail = lookupPart(key.slice(i + 1), 9);
    if (tail !== undefined) return key.slice(0, i + 1) + tail;
  }
  return undefined;
}

export function translate(text: string): string | null {
  const core = text.trim();
  if (!core || !/[A-Za-z]/.test(core)) return null;
  const { key, nums } = split(core);
  const ro = lookup(key);
  if (ro === undefined) return null;
  const out = ro.replace(/\{(\d+)\}/g, (_, i) => nums[Number(i)] ?? "");
  // keep the spaces around the text as they were
  return text.replace(core, () => out);
}

const ATTRS = ["placeholder", "title", "aria-label"] as const;
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE"]);
/** Text we wrote ourselves, so a mutation caused by us is not translated twice. */
const ours = new WeakMap<Node, string>();
const oursAttr = new WeakMap<Element, Record<string, string>>();

function doText(n: Text) {
  const v = n.nodeValue ?? "";
  if (ours.get(n) === v) return;
  const p = n.parentElement;
  if (!p || SKIP.has(p.tagName) || p.closest("[data-no-i18n]")) return;
  const t = translate(v);
  if (t !== null && t !== v) {
    ours.set(n, t);
    n.nodeValue = t;
  }
}

function doAttrs(el: Element) {
  if (el.closest("[data-no-i18n]")) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const t = translate(v);
    if (t !== null && t !== v) {
      el.setAttribute(a, t);
      oursAttr.set(el, { ...oursAttr.get(el), [a]: t });
    }
  }
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return doText(root as Text);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (SKIP.has(el.tagName)) return;
  doAttrs(el);
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null;
  while ((n = tw.nextNode())) {
    if (n.nodeType === Node.TEXT_NODE) doText(n as Text);
    else doAttrs(n as Element);
  }
}

let observer: MutationObserver | null = null;

/** Start or stop translating, following the language preference. */
export function applyLanguage() {
  const ro = getPrefs().lang === "ro";
  if (!ro) {
    observer?.disconnect();
    observer = null;
    return; // the app re-renders in English when the language changes
  }
  if (observer) return;
  walk(document.body);
  observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "characterData") doText(m.target as Text);
      else if (m.type === "attributes") doAttrs(m.target as Element);
      else m.addedNodes.forEach(walk);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] });
}

/**
 * Dev helper: lists English texts on the current screen that have no Romanian entry yet.
 * In the browser console: __missingRo()
 */
export function missingRo(): string[] {
  const out = new Set<string>();
  const add = (s: string | null) => {
    const core = (s ?? "").trim();
    if (!core || !/[A-Za-z]{2}/.test(core)) return;
    const { key } = split(core);
    if (lookup(key) === undefined) out.add(key);
  };
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null;
  while ((n = tw.nextNode())) {
    if (n.nodeType === Node.TEXT_NODE) {
      const p = (n as Text).parentElement;
      if (p && !SKIP.has(p.tagName) && !p.closest("[data-no-i18n]") && ours.get(n) !== n.nodeValue) add(n.nodeValue);
    } else for (const a of ATTRS) {
      const v = (n as Element).getAttribute(a);
      if (oursAttr.get(n as Element)?.[a] !== v) add(v);
    }
  }
  return [...out];
}

if (import.meta.env.DEV) (window as unknown as { __missingRo: typeof missingRo }).__missingRo = missingRo;
