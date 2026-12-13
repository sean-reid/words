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
});
