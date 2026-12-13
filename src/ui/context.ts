import type { Graph, Metrics, Words } from "../data/format";

export interface Dataset {
  dict: string;
  words: Words;
  graph: Graph;
  metrics: Metrics;
}

export const wordHref = (dict: string, word: string): string =>
  `/${encodeURIComponent(dict)}/${encodeURIComponent(word)}`;

export function link(dict: string, word: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.href = wordHref(dict, word);
  a.textContent = word;
  return a;
}
