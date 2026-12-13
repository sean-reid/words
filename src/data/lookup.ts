import type { Words } from "./format";

/** The spellings a typed word may stand for: as typed, lowercase, then capitalised. */
export function spellings(text: string): string[] {
  const lower = text.toLowerCase();
  const first = [...lower][0] ?? "";
  const cap = first.toUpperCase() + lower.slice(first.length);
  return [...new Set([text, lower, cap])];
}

export function findWord(words: Words, text: string): number {
  for (const s of spellings(text)) {
    const id = words.find(s);
    if (id >= 0) return id;
  }
  return -1;
}
