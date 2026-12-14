import { describe, expect, it } from "vitest";
import type { Words } from "../../src/data/format";
import { findWord, spellings } from "../../src/data/lookup";
import { suggest } from "../../src/ui/search";

const stored = ["Haus", "Sein", "sein", "god"];

const words: Words = {
  n: stored.length,
  word: (id) => stored[id]!,
  find: (w) => stored.indexOf(w),
  prefix: (p, limit) =>
    stored.flatMap((w, i) => (w.startsWith(p) ? [i] : [])).slice(0, limit),
};

describe("word lookup", () => {
  it("tries the typed, lowercase and capitalised spellings once each", () => {
    expect(spellings("haus")).toEqual(["haus", "Haus"]);
    expect(spellings("GOD")).toEqual(["GOD", "god", "God"]);
  });

  it("reads a decomposed Vietnamese word as its composed headword", () => {
    const vi = ["người", "nước"];
    const w: Words = {
      n: vi.length,
      word: (id) => vi[id]!,
      find: (x) => vi.indexOf(x),
      prefix: (p, limit) =>
        vi.flatMap((x, i) => (x.startsWith(p) ? [i] : [])).slice(0, limit),
    };
    const typed = "người".normalize("NFD");
    expect(typed).not.toBe("người");
    expect(spellings(typed)).toContain("người");
    expect(findWord(w, typed)).toBe(0);
    expect(suggest(w, "nướ".normalize("NFD"))).toEqual([1]);
  });

  it("finds a capitalised headword from a lowercase path", () => {
    expect(findWord(words, "haus")).toBe(0);
    expect(findWord(words, "Haus")).toBe(0);
  });

  it("finds a lowercase headword from a capitalised path", () => {
    expect(findWord(words, "God")).toBe(3);
  });

  it("prefers the exact spelling when both cases exist", () => {
    expect(findWord(words, "Sein")).toBe(1);
    expect(findWord(words, "sein")).toBe(2);
  });

  it("returns -1 for a missing word", () => {
    expect(findWord(words, "nothing")).toBe(-1);
  });

  it("suggests a capitalised headword for a lowercase prefix", () => {
    expect(suggest(words, "hau")).toEqual([0]);
  });

  it("opens a lowercase English headword from a capitalised path", () => {
    const english = ["moon", "paris", "turkey", "Turkey"];
    const w: Words = {
      n: english.length,
      word: (id) => english[id]!,
      find: (x) => english.indexOf(x),
      prefix: (p, limit) =>
        english.flatMap((x, i) => (x.startsWith(p) ? [i] : [])).slice(0, limit),
    };
    expect(findWord(w, "Paris")).toBe(1);
    expect(w.word(findWord(w, "Paris"))).toBe("paris");
    expect(findWord(w, "turkey")).toBe(2);
    expect(findWord(w, "Turkey")).toBe(3);
    english.forEach((x, i) => expect(findWord(w, x)).toBe(i));
  });

  it("suggests the exact-case word first, which Enter picks", () => {
    expect(suggest(words, "Sein")[0]).toBe(1);
    expect(suggest(words, "sein")[0]).toBe(2);
  });
});
