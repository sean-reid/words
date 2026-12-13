import type { DefSense } from "../data/defs";
import type { Graph, Metrics, Structure, Words } from "../data/format";

export interface Dataset {
  dict: string;
  words: Words;
  graph: Graph;
  metrics: Metrics;
  structure?: () => Promise<Structure | null>;
  definitions?: (id: number) => Promise<DefSense[] | null>;
}

const segment = (s: string): string =>
  /^\.+$/.test(s) ? "%2E".repeat(s.length) : encodeURIComponent(s);

export const dictHref = (dict: string): string => `/${segment(dict)}`;

export const wordHref = (dict: string, word: string): string =>
  `${dictHref(dict)}/${segment(word)}`;

const LANG: Record<string, string> = { shuowen: "zh-Hant" };

/** The language of a dictionary's words when it differs from the interface's. */
export const langOf = (dict: string): string | undefined => LANG[dict];

/** Marks `el` with the language of the dictionary's words, so only they take its voice and font. */
export function tag<T extends HTMLElement>(el: T, dict: string): T {
  const lang = langOf(dict);
  if (lang) el.lang = lang;
  return el;
}

export function link(dict: string, word: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.href = wordHref(dict, word);
  a.textContent = word;
  return tag(a, dict);
}

export const plainClick = (e: MouseEvent): boolean =>
  e.button === 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);
