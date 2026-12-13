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

export function link(dict: string, word: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.href = wordHref(dict, word);
  a.textContent = word;
  return a;
}

export const plainClick = (e: MouseEvent): boolean =>
  e.button === 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);
