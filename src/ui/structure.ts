import type { Structure, StructureRef, StructureRole } from "../data/format";
import { type Dataset, link, tag } from "./context";

type Part = string | HTMLElement;

const han = (text: string, data: Dataset): Part => {
  const span = tag(document.createElement("span"), data.dict);
  span.textContent = text;
  return span.lang ? span : text;
};

const key = (r: StructureRef): string =>
  "id" in r ? `#${r.id}` : "ch" in r ? r.ch : r.text;

// Each character of a phrase that is a headword other than the one shown links to its page.
function phrase(text: string, self: number, data: Dataset): Part[] {
  const parts: Part[] = [];
  let run = "";
  for (const ch of text) {
    const id = data.words.find(ch);
    if (id < 0 || id === self) {
      run += ch;
      continue;
    }
    if (run) parts.push(han(run, data));
    run = "";
    parts.push(link(data.dict, ch));
  }
  if (run) parts.push(han(run, data));
  return parts;
}

function item(r: StructureRef, self: number, data: Dataset): Part[] {
  if ("id" in r) return [link(data.dict, data.words.word(r.id))];
  if ("ch" in r) return [han(r.ch, data)];
  return [
    ...phrase(r.text, self, data),
    ...(r.note ? [" (", han(r.note, data), ")"] : []),
  ];
}

function listed(
  refs: StructureRef[],
  sep: [string, string],
  self: number,
  data: Dataset,
): Part[] {
  return refs.flatMap((r, i) => [
    ...(i === 0 ? [] : [i === refs.length - 1 ? sep[1] : sep[0]]),
    ...item(r, self, data),
  ]);
}

const upper = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/** One paragraph of prose on how a character is built, or null when it has no structure. */
export function structureLine(
  structure: Structure,
  id: number,
  data: Dataset,
): HTMLParagraphElement | null {
  const all = structure.refs(id);
  const seen = new Set<string>();
  const of = (role: StructureRole): StructureRef[] =>
    all.filter((r) => {
      const k = `${r.role}${key(r)}`;
      const fresh = r.role === role && !seen.has(k);
      if (fresh) seen.add(k);
      return fresh;
    });
  const phonetic = of("phonetic");
  const sounds = new Set(phonetic.map(key));
  const and: [string, string] = [", ", " and "];
  const sentences: Part[][] = [];
  const clauses = [
    ["from", of("component")],
    ["sounds like", phonetic],
  ] as const;
  const built = clauses
    .filter(([, refs]) => refs.length > 0)
    .map(([lead, refs], i) => [
      i === 0 ? upper(lead) : lead,
      " ",
      ...listed(refs, and, id, data),
    ]);
  built.forEach((c, i) =>
    i === 0 ? sentences.push(c) : sentences[0]!.push(", ", ...c),
  );
  const form = of("form");
  if (form.length > 0) {
    sentences.push(["Picture: ", ...listed(form, ["; ", "; "], id, data)]);
  }
  const reading = of("reading").filter((r) => !sounds.has(key(r)));
  if (reading.length > 0) {
    sentences.push(["Read like ", ...listed(reading, and, id, data)]);
  }
  const variant = of("variant");
  if (variant.length > 0) {
    sentences.push(["Also written ", ...listed(variant, and, id, data)]);
  }
  if (sentences.length === 0) return null;
  const p = document.createElement("p");
  p.className = "ws-structure";
  sentences.forEach((s, i) => p.append(...(i === 0 ? [] : [" "]), ...s, "."));
  return p;
}
