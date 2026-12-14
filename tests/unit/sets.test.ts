import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { Meta } from "../../src/app/data";
import {
  SETS,
  findSet,
  inSet,
  members,
  parseSelection,
  setSearch,
} from "../../src/app/sets";
import {
  decodeLayout,
  decodeMetrics,
  type Metrics,
} from "../../src/data/format";

const out = process.env.WORDGRAPH_OUT;
const buf = (f: string) => {
  const b = readFileSync(join(out!, f));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};
const get = (key: string) => findSet(key)!;

describe("the set query", () => {
  it("reads a known set and ignores anything else", () => {
    expect(parseSelection("?set=never-used")?.set.key).toBe("never-used");
    expect(parseSelection("?x=1&set=core")?.set.key).toBe("core");
    expect(parseSelection("?set=nope")).toBeNull();
    expect(parseSelection("")).toBeNull();
  });

  it("writes the key back", () => {
    for (const s of SETS) {
      expect(parseSelection(setSearch(s.key))).toEqual({ set: s, word: null });
    }
    expect(setSearch(null)).toBe("");
  });

  it("needs a word for one island and keeps it readable", () => {
    expect(parseSelection("?set=island")).toBeNull();
    expect(parseSelection("?set=islands")?.word).toBeNull();
    expect(setSearch("island", "dog")).toBe("?set=island&w=dog");
    expect(parseSelection(setSearch("island", "a b&c"))?.word).toBe("a b&c");
    expect(parseSelection("?set=cycle")?.set.key).toBe("cycle");
  });
});

describe.skipIf(!out)("sets over the wordgraph fixture", () => {
  let meta: Meta;
  let metrics: Metrics;
  let order: Uint32Array;
  beforeAll(() => {
    meta = JSON.parse(readFileSync(join(out!, "meta.json"), "utf8")) as Meta;
    metrics = decodeMetrics(buf("metrics.bin") as ArrayBuffer);
    order = decodeLayout(buf("layout.bin") as ArrayBuffer).order;
  });

  const list = (key: string, hide = false) =>
    members(get(key), order, metrics.band, metrics.flags, hide);

  it("counts every set the way meta.json does", () => {
    for (const s of SETS) {
      expect(list(s.key).ids.length).toBe(s.count(meta));
    }
  });

  it("nests the core and the grounding set in the kernel", () => {
    const kernel = new Set(list("kernel").ids);
    expect(kernel.size).toBe(meta.kernel);
    for (const id of list("core").ids) expect(kernel.has(id)).toBe(true);
    for (const id of list("grounding").ids) expect(kernel.has(id)).toBe(true);
  });

  it("keeps the bands apart and covers every word once", () => {
    const seen = new Uint8Array(metrics.band.length);
    for (const key of [
      "core",
      "kernel-rest",
      "used",
      "never-used",
      "unreachable",
    ]) {
      for (const id of list(key).ids) seen[id]!++;
    }
    for (let id = 0; id < seen.length; id++) {
      expect(seen[id]).toBe(1);
      expect(inSet(get("kernel"), metrics.band[id]!, metrics.flags[id]!)).toBe(
        metrics.band[id]! <= 1,
      );
    }
  });

  it("lists words by PageRank order", () => {
    const { ids } = list("kernel");
    const at = new Map(Array.from(order, (id, i) => [id, i]));
    for (let i = 1; i < ids.length; i++) {
      expect(at.get(ids[i]!)!).toBeGreaterThan(at.get(ids[i - 1]!)!);
    }
  });

  it("drops function words when asked and counts them", () => {
    for (const s of SETS) {
      const all = list(s.key);
      const some = list(s.key, true);
      expect(some.ids.length + some.hidden).toBe(all.ids.length);
      for (const id of some.ids) expect(metrics.flags[id]! & 8).toBe(0);
    }
  });
});
