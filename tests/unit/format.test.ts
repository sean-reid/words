import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  type Graph,
  type Metrics,
  type Words,
  decodeGraph,
  decodeLayout,
  decodeMetrics,
  decodeWords,
} from "../../src/data/format";
import { buildFixture } from "../../scripts/fixture.mjs";

const out = process.env.WORDGRAPH_OUT;

function bytes(file: string): ArrayBuffer {
  const b = readFileSync(join(out!, file));
  return b.buffer.slice(
    b.byteOffset,
    b.byteOffset + b.byteLength,
  ) as ArrayBuffer;
}

interface Meta {
  bands: number[];
  core: number;
  kernel: number;
  grounding_set: number;
  self_loops: number;
  function_words: number;
  defs_shard: number;
  files: { file: string; bytes: number; gzip: number; sha256: string }[];
}

function readMeta(): Meta {
  return JSON.parse(readFileSync(join(out!, "meta.json"), "utf8")) as Meta;
}

const WORDS = [
  "bright",
  "dark",
  "dog",
  "gloom",
  "hound",
  "light",
  "moon",
  "of",
  "sky",
  "star",
  "sun",
  "twilight",
];

describe.skipIf(!out)("data format v1 from the wordgraph fixture", () => {
  let words: Words;
  let graph: Graph;
  let layout: ReturnType<typeof decodeLayout>;
  let metrics: Metrics;
  let meta: ReturnType<typeof readMeta>;
  beforeAll(() => {
    words = decodeWords(bytes("words.bin"));
    graph = decodeGraph(bytes("graph.bin"));
    layout = decodeLayout(bytes("layout.bin"));
    metrics = decodeMetrics(bytes("metrics.bin"));
    meta = readMeta();
  });
  const id = (w: string) => {
    const i = words.find(w);
    expect(i, w).toBeGreaterThanOrEqual(0);
    return i;
  };
  const names = (ids: ArrayLike<number>) =>
    Array.from(ids, (i) => words.word(i));
  const outOf = (w: string) =>
    names(graph.outAdj.subarray(graph.outOff[id(w)], graph.outOff[id(w) + 1]));
  const inOf = (w: string) =>
    names(graph.inAdj.subarray(graph.inOff[id(w)], graph.inOff[id(w) + 1]));

  it("keeps the words in byte order and finds each one", () => {
    expect(words.n).toBe(12);
    expect(Array.from({ length: 12 }, (_, i) => words.word(i))).toEqual(WORDS);
    WORDS.forEach((w, i) => expect(words.find(w)).toBe(i));
    for (const missing of ["", "a", "moo", "moons", "sunny", "zebra"]) {
      expect(words.find(missing), missing).toBe(-1);
    }
  });

  it("lists the words under a prefix in byte order", () => {
    const at = (p: string, limit = 99) =>
      names(words.prefix(p, limit)).join(" ");
    expect(at("s")).toBe("sky star sun");
    expect(at("st")).toBe("star");
    expect(at("sun")).toBe("sun");
    expect(at("")).toBe(WORDS.join(" "));
    expect(at("", 3)).toBe("bright dark dog");
    expect(at("d")).toBe("dark dog");
    expect(at("do")).toBe("dog");
    expect(at("t")).toBe("twilight");
    expect(at("moo")).toBe("moon");
    expect(at("moons")).toBe("");
    expect(at("zebra")).toBe("");
    expect(at("a")).toBe("");
    expect(at("s", 0)).toBe("");
    expect(words.prefix("s", 2)).toEqual([8, 9]);
  });

  it("stores out-adjacency and derives in-adjacency", () => {
    expect(graph.n).toBe(12);
    expect(graph.m).toBe(22);
    expect(outOf("light")).toEqual([
      "bright",
      "dark",
      "star",
      "sun",
      "twilight",
    ]);
    expect(outOf("dog")).toEqual(["hound"]);
    expect(outOf("twilight")).toEqual([]);
    expect(inOf("star")).toEqual(["bright", "light", "of", "sky", "sun"]);
    expect(inOf("bright")).toEqual(["light", "of"]);
    expect(inOf("dog")).toEqual([]);
    expect(outOf("bright")).toContain("light");
    expect(outOf("light")).toContain("bright");
    expect(inOf("sky")).toEqual(["star", "sun"]);
  });

  it("assigns bands, depth, cycles and flags", () => {
    const at = (w: string) => id(w);
    const band = (w: string) => metrics.band[at(w)];
    expect(["sun", "star", "sky"].map(band)).toEqual([0, 0, 0]);
    expect(["light", "bright", "of"].map(band)).toEqual([1, 1, 1]);
    expect(band("dark")).toBe(2);
    expect(["gloom", "moon", "twilight"].map(band)).toEqual([3, 3, 3]);
    expect(["dog", "hound"].map(band)).toEqual([4, 4]);

    expect(metrics.depth[at("sun")]).toBe(0);
    expect(metrics.depth[at("gloom")]).toBe(1);
    expect(metrics.depth[at("dog")]).toBe(255);

    expect(metrics.shortestCycle[at("sun")]).toBe(2);
    expect(metrics.shortestCycle[at("light")]).toBe(2);
    expect(metrics.shortestCycle[at("dark")]).toBe(0);

    const flags = (w: string) => metrics.flags[at(w)];
    expect(flags("sun")).toBe(0b00111);
    expect(flags("sky")).toBe(0b10011);
    expect(flags("of")).toBe(0b01001);
    expect(flags("dog")).toBe(0);

    expect(metrics.scc[at("sun")]).toBe(0);
    expect(metrics.scc[at("light")]).toBe(metrics.scc[at("bright")]);
    expect(metrics.scc[at("light")]).toBe(1);
    expect(metrics.scc[at("dog")]).not.toBe(metrics.scc[at("hound")]);
  });

  it("orders the layout by pagerank and keeps points in range", () => {
    expect(layout.n).toBe(12);
    expect(layout.xy.length).toBe(24);
    expect(names(layout.order.subarray(0, 3))).toEqual([
      "bright",
      "light",
      "of",
    ]);
    expect(Array.from(layout.order).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 12 }, (_, i) => i),
    );
    const pr = Array.from(layout.order, (i) => metrics.pagerank[i]!);
    expect(pr).toEqual([...pr].sort((a, b) => b - a));
    expect(Math.max(...layout.xy)).toBe(65535);
    expect(Math.min(...layout.xy)).toBe(0);
    expect(layout.order.byteOffset % 4).toBe(0);
  });

  it("agrees with meta.json", () => {
    expect(meta).toMatchObject({
      format: 1,
      id: "webster-1913",
      licence: "Public domain",
      nodes: words.n,
      edges: graph.m,
    });
    const counts = [0, 0, 0, 0, 0];
    metrics.band.forEach((b) => counts[b]!++);
    expect(meta.bands).toEqual(counts);
    expect(meta.core).toBe(metrics.scc.filter((c) => c === 0).length);
    expect(meta.kernel).toBe(metrics.flags.filter((f) => f & 1).length);
    expect(meta.grounding_set).toBe(metrics.flags.filter((f) => f & 4).length);
    expect(meta.self_loops).toBe(metrics.flags.filter((f) => f & 16).length);
    expect(meta.function_words).toBe(metrics.flags.filter((f) => f & 8).length);
    expect(meta.files.map((f: { file: string }) => f.file)).toEqual([
      "words.bin",
      "graph.bin",
      "layout.bin",
      "metrics.bin",
      "thumb.svg",
      "defs/000.bin",
    ]);
    expect(meta.defs_shard).toBeGreaterThanOrEqual(words.n);
    for (const f of meta.files) {
      const raw = readFileSync(join(out!, f.file));
      expect(f.bytes).toBe(raw.length);
      expect(f.gzip).toBeGreaterThan(0);
      expect(f.sha256).toBe(createHash("sha256").update(raw).digest("hex"));
    }
  });

  it("writes a thumbnail under 40 KB", () => {
    const svg = readFileSync(join(out!, "thumb.svg"), "utf8");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(svg.length).toBeLessThan(40 * 1024);
    expect(svg).toContain("<ellipse");
    expect(svg).toContain("h0");
  });

  it("rejects words.bin with bad offsets or a corrupt block", () => {
    const good = bytes("words.bin");
    const bad = good.slice(0);
    new DataView(bad).setUint32(12, 0xffffff, true);
    expect(() => decodeWords(bad)).toThrow(/WGW1/);
    const swapped = good.slice(0);
    const v = new DataView(swapped);
    v.setUint32(12, v.getUint32(16, true) + 1, true);
    expect(() => decodeWords(swapped)).toThrow(/WGW1/);
    const corrupt = good.slice(0);
    const first = new DataView(corrupt).getUint32(12, true);
    new Uint8Array(corrupt)[first] = 0xff;
    new Uint8Array(corrupt)[first + 1] = 0xff;
    expect(() => decodeWords(corrupt).word(0)).toThrow(/WGW1/);
  });

  it("rejects a wrong magic and a truncated file", () => {
    expect(() => decodeGraph(bytes("words.bin"))).toThrow(/magic WGG1/);
    expect(() => decodeWords(bytes("words.bin").slice(0, 20))).toThrow(/WGW1/);
    expect(() => decodeMetrics(bytes("metrics.bin").slice(0, 40))).toThrow(
      /WGM1/,
    );
    expect(() => decodeLayout(bytes("layout.bin").slice(0, 30))).toThrow(
      /WGL1/,
    );
    expect(() => decodeGraph(bytes("graph.bin").slice(0, 30))).toThrow(/WGG1/);
  });
});

describe.skipIf(!out)("prefix search across many blocks", () => {
  it("agrees with a plain filter over 600 sorted words", () => {
    const letters = "abcdefghij";
    const heads: string[] = [];
    for (const a of letters)
      for (const b of letters) for (const c of "abcdef") heads.push(a + b + c);
    const text = [
      "*** START OF THE PROJECT GUTENBERG EBOOK TEST ***",
      ...heads.map(
        (h) =>
          `${h.toUpperCase()}\n${h}, n. Etym: [Test.]\n\nDefn: Full of light.\n`,
      ),
      "*** END OF THE PROJECT GUTENBERG EBOOK TEST ***",
    ].join("\n");
    const dir = mkdtempSync(join(tmpdir(), "wordgraph-prefix-"));
    const src = join(dir, "in.txt");
    writeFileSync(src, text);
    const dict = buildFixture(src)!;
    const b = readFileSync(join(dict, "words.bin"));
    const words = decodeWords(
      b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer,
    );
    expect(words.n).toBeGreaterThan(500);
    const all = Array.from({ length: words.n }, (_, i) => words.word(i));
    for (const p of [
      "",
      "a",
      "ab",
      "abc",
      "j",
      "jj",
      "jjf",
      "jjg",
      "ae",
      "zz",
      "ba",
      "c",
    ]) {
      const want = all.filter((w) => w.startsWith(p));
      const got = words.prefix(p, 1000).map((i) => words.word(i));
      expect(got, p).toEqual(want);
      expect(words.prefix(p, 7).length, p).toBe(Math.min(7, want.length));
    }
  });
});
