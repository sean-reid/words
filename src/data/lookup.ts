import type { Words } from "./format";

/** The spellings a typed word may stand for: as typed, composed (NFC), lowercase, then capitalised. */
export function spellings(text: string): string[] {
  const composed = text.normalize("NFC");
  const lower = composed.toLowerCase();
  const first = [...lower][0] ?? "";
  const cap = first.toUpperCase() + lower.slice(first.length);
  return [...new Set([text, composed, lower, cap])];
}

export function findWord(words: Words, text: string): number {
  for (const s of spellings(text)) {
    const id = words.find(s);
    if (id >= 0) return id;
  }
  return -1;
}
