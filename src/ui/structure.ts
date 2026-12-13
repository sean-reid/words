import type { Structure, StructureRef, StructureRole } from "../data/format";
import { type Dataset, link } from "./context";

type Part = string | HTMLAnchorElement;

const key = (r: StructureRef): string => ("id" in r ? `#${r.id}` : r.ch);

function listed(refs: StructureRef[], data: Dataset): Part[] {
  const out: Part[] = [];
  refs.forEach((r, i) => {
    if (i > 0) out.push(i === refs.length - 1 ? " and " : ", ");
    out.push("id" in r ? link(data.dict, data.words.word(r.id)) : r.ch);
  });
  return out;
}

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
  const sentences: [string, StructureRef[]][][] = [
    [
      ["from", of("component")],
      ["sounds like", phonetic],
      ["picture of", of("form")],
    ],
    [["read like", of("reading").filter((r) => !sounds.has(key(r)))]],
    [["also written", of("variant")]],
  ];
  const p = document.createElement("p");
  p.className = "ws-structure";
  for (const clauses of sentences) {
    const used = clauses.filter(([, refs]) => refs.length > 0);
    used.forEach(([phrase, refs], i) => {
      const text =
        i === 0 ? phrase[0]!.toUpperCase() + phrase.slice(1) : phrase;
      p.append(i === 0 ? "" : ", ", text, " ", ...listed(refs, data));
    });
    if (used.length > 0) p.append(". ");
  }
  if (p.childNodes.length === 0) return null;
  p.lastChild!.textContent = ".";
  return p;
}
