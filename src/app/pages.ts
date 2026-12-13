import type { DictSummary, Index } from "./data";
import { esc, num } from "./html";
import { routePath } from "./router";

export const LEDE =
  "Every word links to the words its definitions use. Rings run from the core, where every word defines and is defined by the rest, out to words no definition ever needs.";

const SHORT: Record<string, string> = {
  "webster-1913": "Webster's 1913",
  wordnet: "WordNet",
  "wiktionary-en": "Wiktionary",
  "wiktionary-fr": "Wiktionary FR",
  "wiktionary-de": "Wiktionary DE",
  "wiktionary-ru": "Wiktionary RU",
  "toki-pona": "Toki Pona",
  shuowen: "Shuowen",
};

export const shortName = (d: Pick<DictSummary, "id" | "name">): string =>
  SHORT[d.id] ?? d.name;

const link = (id: string, text: string, current: boolean): string =>
  `<a href="${routePath({ kind: "dict", dict: id })}"${current ? ' aria-current="page"' : ""}>${esc(text)}</a>`;

export function tabs(index: Index | null, current: string | null): string {
  return (index?.dictionaries ?? [])
    .map((d) => link(d.id, shortName(d), d.id === current))
    .join("");
}

export function indexPage(
  index: Index,
  thumb: (version: string, id: string) => string,
): string {
  const rows = index.dictionaries
    .map((d) => {
      const stats = [
        [d.nodes, "words"],
        [d.edges, "links"],
        [d.kernel, "in the kernel"],
      ]
        .map(([n, label]) => `<span>${num(n as number)} ${label}</span>`)
        .join("");
      return `<li><img src="${esc(thumb(index.version, d.id))}" alt="" width="112" height="112" loading="lazy"><div><h2>${link(d.id, d.name, false)}</h2><p class="stats">${stats}</p><p class="licence">${esc(d.licence)}</p></div></li>`;
    })
    .join("");
  return `<div class="plain"><h1 tabindex="-1">words</h1><p class="lede">Each dictionary here is a graph. Every headword is a node, with a link from each word in a definition to the word it defines.</p><ul class="dicts">${rows}</ul></div>`;
}

export function dictPage(d: DictSummary): string {
  return `<div class="dict"><div class="mapwrap"><div id="map"><div class="progress" id="progress" role="status"></div></div><div class="legend" id="legend"></div></div><aside><div id="word"></div><section id="path-section" hidden><h2>Shortest path</h2><div id="path"></div></section><h1 tabindex="-1">${esc(d.name)}</h1><p class="lede">${LEDE}</p><div id="summary"></div><div id="foot"></div></aside></div>`;
}

export const notFoundPage = (): string =>
  `<div class="plain"><h1 tabindex="-1">Not found</h1><p>There is nothing at this address. <a href="/">Back to the dictionaries.</a></p></div>`;

export const loadingPage = (): string =>
  `<div class="plain"><p class="retry" role="status">Loading</p></div>`;

export const errorPage = (what: string): string =>
  `<div class="plain"><p class="retry" role="alert">Could not load ${esc(what)}. <button type="button" data-retry>Retry</button></p></div>`;

export const mapError = (): string =>
  `<p class="retry maperr" role="alert">Could not load the map. <button type="button" data-retry>Retry</button></p>`;
