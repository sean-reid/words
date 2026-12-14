import type { Meta } from "./data";
import { wordHref } from "../ui/context";
import { esc, num, plural } from "./html";

export const BAND_NAMES = [
  "Core",
  "Kernel",
  "Used",
  "Never used",
  "Unreachable",
];

export function legend(meta: Meta): string {
  return BAND_NAMES.map(
    (name, i) =>
      `<span style="--sw: var(--grey-${i})">${name} ${num(meta.bands[i] ?? 0)}</span>`,
  ).join("");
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

function cycles(meta: Meta): string {
  const chain = meta.longest_shortest_cycle;
  const loop =
    chain.length > 0
      ? ` The longest of the shortest loops takes ${chain.length} steps:</p><p class="chain">${[...chain, chain[0]!].map(esc).join(" <i>→</i> ")}`
      : "";
  return section(
    "Cycles",
    `<div class="big">${plural(meta.two_cycles, "mutual definition")}</div><p>${plural(meta.three_cycles, "three-word loop")}.${loop}</p>`,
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
    `<div class="big">${plural(n, "island")}</div>${note && `<p>${note}</p>`}`,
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
      `<div class="big">${plural(meta.kernel, "word")}</div><p>Remove every word that defines nothing, then repeat until nothing more falls away. What is left is the kernel; ${num(meta.core)} of its words can each reach every other by following definitions.</p>`,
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
