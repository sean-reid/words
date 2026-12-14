import type { Meta } from "./data";
import { wordHref } from "../ui/context";
import { esc, fmt, num, plural } from "./html";
import { fadesBar, findSet, spansBand, type Selection } from "./sets";

const BAR = ["core", "kernel-rest", "used", "never-used", "unreachable"];

function pressed(active: Selection | null, key: string): string {
  return `data-set="${key}" aria-pressed="${active?.set.key === key}"`;
}

const fades = (active: Selection | null): boolean =>
  !!active && fadesBar(active.set);
const inBar = (active: Selection | null, band: number): boolean =>
  !fades(active) || spansBand(active!.set, band);

/** Fades the bar segments outside the selection, leaving the ones it covers at full strength. */
export function markBar(root: ParentNode, active: Selection | null): void {
  const bar = root.querySelector<HTMLElement>(".bar");
  if (!bar) return;
  for (const b of root.querySelectorAll<HTMLElement>(
    "[data-band], [data-twin]",
  )) {
    b.dataset.in = String(
      inBar(active, Number(b.dataset.band ?? b.dataset.twin)),
    );
  }
}

export function legend(meta: Meta, active: Selection | null): string {
  const share = (n: number) => ((100 * n) / Math.max(1, meta.nodes)).toFixed(3);
  const label = (key: string) => {
    const set = findSet(key)!;
    return `${set.name} <span class="num">${num(set.count(meta))}</span>`;
  };
  const segments = BAR.map((key, i) => {
    const count = findSet(key)!.count(meta);
    return `<button type="button" ${pressed(active, key)} data-band="${i}" data-in="${inBar(active, i)}" style="--sw: var(--grey-${i}); --lc: var(--grey-${i}-label); flex-grow: ${count}" aria-label="${findSet(key)!.name}, ${fmt(count)} words"><span>${label(key)}</span></button>`;
  }).join("");
  const twins = BAR.map(
    (key, i) =>
      `<button type="button" class="twin" ${pressed(active, key)} data-twin="${i}" data-in="${inBar(active, i)}" style="--sw: var(--grey-${i})" hidden>${label(key)}</button>`,
  ).join("");
  const islands = meta.islands.length
    ? `<button type="button" class="chip" data-set="islands" aria-pressed="${active?.set.key === "islands" || active?.set.key === "island"}">Islands <span class="num">${num(meta.islands.length)}</span></button>`
    : "";
  return `<div class="over"><button type="button" class="tab" ${pressed(active, "kernel")} style="--w: ${share(meta.kernel)}%">${label("kernel")}</button></div><div class="bar">${segments}</div><div class="under" style="--g: ${share(meta.grounding_set)}%"><button type="button" class="rule" ${pressed(active, "grounding")}>${label("grounding")}</button>${twins}${islands}</div>`;
}

/** Hides each segment's label that its segment is too narrow for, and shows its twin under the bar. */
export function fitBar(root: ParentNode): void {
  for (const b of root.querySelectorAll<HTMLElement>(".bar [data-band]")) {
    const name = b.firstElementChild as HTMLElement;
    const fits = name.offsetWidth + 12 <= b.clientWidth;
    b.dataset.fits = String(fits);
    if (fits) {
      b.removeAttribute("aria-hidden");
      b.removeAttribute("tabindex");
    } else {
      b.setAttribute("aria-hidden", "true");
      b.tabIndex = -1;
    }
    const twin = root.querySelector<HTMLElement>(
      `[data-twin="${b.dataset.band}"]`,
    );
    if (twin) twin.hidden = fits;
  }
}

const section = (title: string, body: string): string =>
  `<section><h2>${title}</h2>${body}</section>`;

const wordLink = (dict: string, word: string): string =>
  `<a href="${esc(wordHref(dict, word))}">${esc(word)}</a>`;

const list = (dict: string, words: string[]): string =>
  words.map((w) => wordLink(dict, w)).join(", ");

export function ranks(meta: Meta, functionWords: boolean): string {
  const top = functionWords ? meta.top_used : meta.content.top_used;
  return top
    .slice(0, 12)
    .map(([w, k]) => `<li>${wordLink(meta.id, w)}${num(k)}</li>`)
    .join("");
}

export function rings(meta: Meta, functionWords: boolean): string {
  const cliques = functionWords
    ? meta.largest_cliques
    : meta.content.largest_cliques;
  return cliques
    .slice(0, 6)
    .map((c) => `<li>${list(meta.id, c)}</li>`)
    .join("");
}

const ARROW = " <i>→</i> ";
const HEAD = 12;

export function chainHtml(dict: string, chain: string[]): string {
  const items = [...chain, chain[0]!].map((w) => wordLink(dict, w));
  if (chain.length <= HEAD + 2) return items.join(ARROW);
  const middle = items.slice(HEAD, -1).join(ARROW);
  return `${items.slice(0, HEAD).join(ARROW)}<span data-gap>${ARROW}…</span><span data-rest hidden>${ARROW}${middle}</span>${ARROW}${items.at(-1)}`;
}

function cycles(meta: Meta): string {
  const chain = meta.longest_shortest_cycle;
  const more =
    chain.length > HEAD + 2
      ? `<button type="button" class="show" data-expand aria-expanded="false">Show all ${num(chain.length)} words</button> `
      : "";
  const loop =
    chain.length > 0
      ? ` The longest of the shortest loops takes ${chain.length} steps:</p><p class="chain">${chainHtml(meta.id, chain)}</p><p>${more}<button type="button" class="show" data-set="cycle" aria-pressed="false">Show on map</button>`
      : "";
  return section(
    "Cycles",
    `<div class="big">${plural(meta.two_cycles, "pair of words", "pairs of words")} that define each other</div><p>${plural(meta.three_cycles, "loop of three words", "loops of three words")}.${loop}</p>`,
  );
}

function islands(meta: Meta): string {
  const n = meta.weak_components - 1;
  const examples = meta.islands
    .slice(0, 2)
    .map((g) => `<em>${esc(g.join(" and "))}</em>`)
    .join(", ");
  const note = examples
    ? `Small groups cut off from the rest: ${examples}.`
    : "";
  return section(
    "Islands",
    `<div class="big">${plural(n, "island")}</div>${note && `<p>${note}</p>`}${n > 0 ? `<p><button type="button" class="show" data-set="islands" aria-pressed="false">Show on map</button></p>` : ""}`,
  );
}

export function summary(meta: Meta, functionWords: boolean): string {
  return [
    section(
      "Size",
      `<div class="big">${num(meta.nodes)} words, ${num(meta.edges)} links</div><p>${num(meta.never_used)} words are never used to define anything. ${num(meta.self_loops)} use themselves.</p>`,
    ),
    section(
      "The kernel",
      `<div class="big">${plural(meta.kernel, "word")}</div><p>Remove every word that defines nothing, then repeat until nothing more falls away. What is left is the kernel.</p><p>Inside it is the core, ${num(meta.core)} words that can each reach every other by following definitions.</p>`,
    ),
    section(
      "Grounding set",
      `<div class="big">${plural(meta.grounding_set, "word")}</div><p>Learn these and every other word in the dictionary can be reached by definition alone. Found greedily, so the true minimum may be smaller.</p>`,
    ),
    cycles(meta),
    section(
      "Synonym rings",
      `<p>Groups where every word is used to define every other.</p><ul class="rings" id="rings">${rings(meta, functionWords)}</ul>`,
    ),
    section(
      "Most used",
      `<label class="toggle"><input type="checkbox" id="function-words"${functionWords ? " checked" : ""}> Include function words</label><ol class="ranks" id="ranks">${ranks(meta, functionWords)}</ol>`,
    ),
    islands(meta),
  ].join("");
}

const REFERENCE = "https://arxiv.org/abs/1411.0129";
const CODE = "https://github.com/sean-reid/words";
const SOURCE_NAMES: Record<string, string> = {
  "webster-1913": "Project Gutenberg",
  wordnet: "Princeton WordNet",
  "wiktionary-en": "English Wiktionary",
  "wiktionary-fr": "French Wiktionary",
  "wiktionary-de": "German Wiktionary",
  "wiktionary-ru": "Russian Wiktionary",
  "wiktionary-nl": "WikiWoordenboek (Dutch Wiktionary)",
  "wiktionary-pl": "Wikisłownik (Polish Wiktionary)",
  "wiktionary-cs": "Wikislovník (Czech Wiktionary)",
  "wiktionary-el": "Βικιλεξικό (Greek Wiktionary)",
  "wiktionary-simple": "Simple English Wiktionary",
  "wiktionary-pt": "Portuguese Wiktionary",
  "wiktionary-es": "Spanish Wiktionary",
  "wiktionary-it": "Italian Wiktionary",
  "wiktionary-ja": "Japanese Wiktionary",
  "wiktionary-zh": "Chinese Wiktionary",
  "wiktionary-vi": "Vietnamese Wiktionary",
  "toki-pona": "lipu Linku",
  shuowen: "shuowenjiezi/shuowen",
  "reta-vortaro": "revuloj/revo-fonto",
  "johnson-1755": "Lexicons of Early Modern English",
};
const LICENCE_LINKS: Record<string, string> = {
  "Apache-2.0 (text public domain)":
    "https://www.apache.org/licenses/LICENSE-2.0",
  "CC BY 4.0": "https://creativecommons.org/licenses/by/4.0/",
  "CC BY-SA 4.0": "https://creativecommons.org/licenses/by-sa/4.0/",
  "GPL-2.0": "https://www.gnu.org/licenses/old-licenses/gpl-2.0.html",
  "WordNet 3.1 licence":
    "https://wordnet.princeton.edu/license-and-commercial-use",
};

const SHARE_ALIKE = new Set(["CC BY-SA 4.0", "GPL-2.0"]);

const SOURCE_NOTICES: Record<string, string> = {
  "johnson-1755":
    "Lexicons of Early Modern English, ed. Ian Lancashire (Toronto: University of Toronto Press, 2018).",
};

const NOTICES: Record<string, string> = {
  "WordNet 3.1 licence":
    "WordNet 3.1 Copyright 2011 by Princeton University. All rights reserved.",
};

function licenceLine(meta: Meta): string {
  const link = LICENCE_LINKS[meta.licence];
  const name = link
    ? `<a href="${link}">${esc(meta.licence)}</a>`
    : esc(meta.licence);
  if (SHARE_ALIKE.has(meta.licence)) {
    return `Derived from ${esc(meta.name)} by its contributors, under ${name}.`;
  }
  const notice = SOURCE_NOTICES[meta.id] ?? NOTICES[meta.licence];
  return `${notice ? `${esc(notice)} ` : ""}Licence: ${name}.`;
}

function webUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function footer(meta: Meta): string {
  const url = webUrl(meta.url);
  const name = SOURCE_NAMES[meta.id] ?? url?.hostname ?? meta.id;
  const source = url
    ? `<a href="${esc(url.href)}">Source: ${esc(name)}</a>`
    : `<span>Source: ${esc(name)}</span>`;
  return `<footer><p>${licenceLine(meta)}</p>${source}<a href="${REFERENCE}">The latent structure of dictionaries</a><a href="${CODE}">Code</a></footer>`;
}
