import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  type Graph,
  type Metrics,
  type Words,
  decodeGraph,
  decodeMetrics,
  decodeWords,
} from "../../src/data/format";
import { describe as describeWord } from "../../src/graph/describe";
import { neighbours } from "../../src/graph/neighbours";
import { shortestPath } from "../../src/graph/path";

const out = process.env.WORDGRAPH_OUT;

function bytes(file: string): ArrayBuffer {
  const b = readFileSync(join(out!, file));
  return b.buffer.slice(
    b.byteOffset,
    b.byteOffset + b.byteLength,
  ) as ArrayBuffer;
}

function varint(x: number): number[] {
  const o: number[] = [];
  while (x >= 0x80) {
    o.push((x & 0x7f) | 0x80);
    x = Math.floor(x / 128);
  }
  o.push(x);
  return o;
}

function encodeGraph(n: number, edges: [number, number][]): Graph {
  const body: number[] = [];
  for (let u = 0; u < n; u++) {
    const vs = edges
      .filter(([a]) => a === u)
      .map(([, b]) => b)
      .sort((a, b) => a - b);
    body.push(...varint(vs.length));
    let prev = 0;
    for (const v of vs) {
      body.push(...varint(v - prev));
      prev = v;
    }
  }
  const head = new Uint8Array(12);
  head.set(new TextEncoder().encode("WGG1"));
  new DataView(head.buffer).setUint32(4, n, true);
  new DataView(head.buffer).setUint32(8, edges.length, true);
  const all = new Uint8Array(12 + body.length);
  all.set(head);
  all.set(body, 12);
  return decodeGraph(all.buffer);
}

function reachable(g: Graph, from: number, to: number, blocked: Uint8Array) {
  const dist = new Map([[from, 0]]);
  const q = [from];
  for (let h = 0; h < q.length; h++) {
    const u = q[h]!;
    if (u === to) return dist.get(u)!;
    for (let k = g.outOff[u]!; k < g.outOff[u + 1]!; k++) {
      const v = g.outAdj[k]!;
      if (dist.has(v) || (v !== to && blocked[v])) continue;
      dist.set(v, dist.get(u)! + 1);
      q.push(v);
    }
  }
  return -1;
}

describe("shortestPath on hand-built graphs", () => {
  const A = 0;
  const F = 1;
  const B = 2;
  const C = 3;
  const D = 4;
  const g = encodeGraph(5, [
    [A, F],
    [F, B],
    [A, C],
    [C, D],
    [D, B],
  ]);
  const flags = (...fn: number[]) => {
    const f = new Uint8Array(5);
    for (const v of fn) f[v] = 8;
    return { flags: f };
  };

  it("takes the short way unless the middle word is skipped", () => {
    expect(shortestPath(g, A, B)).toEqual([A, F, B]);
    expect(shortestPath(g, A, B, { skipFunctionWords: flags(F) })).toEqual([
      A,
      C,
      D,
      B,
    ]);
    expect(shortestPath(g, A, B, { skipFunctionWords: flags(F, C) })).toBe(
      null,
    );
  });

  it("allows function words at the ends", () => {
    expect(shortestPath(g, A, B, { skipFunctionWords: flags(A, B) })).toEqual([
      A,
      F,
      B,
    ]);
    expect(shortestPath(g, F, B, { skipFunctionWords: flags(F, B) })).toEqual([
      F,
      B,
    ]);
  });

  it("answers null against the edge direction and [a] for a to a", () => {
    expect(shortestPath(g, B, A)).toBe(null);
    expect(shortestPath(g, C, C)).toEqual([C]);
  });

  it("matches a plain BFS on random graphs, reusing its scratch space", () => {
    let seed = 7;
    const rnd = (k: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % k;
    };
    const n = 120;
    const seen = new Set<string>();
    const edges: [number, number][] = [];
    for (let i = 0; i < 260; i++) {
      const a = rnd(n);
      const b = rnd(n);
      if (a !== b && !seen.has(`${a},${b}`)) {
        seen.add(`${a},${b}`);
        edges.push([a, b]);
      }
    }
    const big = encodeGraph(n, edges);
    const fn = new Uint8Array(n);
    for (let i = 0; i < n; i++) fn[i] = rnd(4) === 0 ? 8 : 0;
    const none = new Uint8Array(n);
    for (let i = 0; i < 600; i++) {
      const from = rnd(n);
      const to = rnd(n);
      const skip = i % 2 === 1;
      const want = reachable(big, from, to, skip ? fn : none);
      const got = shortestPath(
        big,
        from,
        to,
        skip ? { skipFunctionWords: { flags: fn } } : {},
      );
      expect(got === null ? -1 : got.length - 1, `${from}->${to}`).toBe(want);
      if (got) {
        expect(got[0]).toBe(from);
        expect(got.at(-1)).toBe(to);
        for (let k = 1; k < got.length; k++) {
          const u = got[k - 1]!;
          const outs = big.outAdj.subarray(big.outOff[u], big.outOff[u + 1]);
          expect(outs).toContain(got[k]);
          if (skip && k < got.length - 1) expect(fn[got[k]!]).toBe(0);
        }
      }
    }
  });
});

describe("neighbours on a graph with a self edge", () => {
  it("leaves the word out of its own lists", () => {
    const g = encodeGraph(3, [
      [0, 0],
      [0, 1],
      [1, 0],
      [2, 0],
    ]);
    const nb = neighbours(g, { pagerank: new Float32Array([3, 2, 1]) }, 0);
    expect(nb).toEqual({ defined: [1, 2], helps: [1], mutual: [1] });
  });
});

describe.skipIf(!out)("graph helpers on the wordgraph fixture", () => {
  let words: Words;
  let graph: Graph;
  let metrics: Metrics;
  beforeAll(() => {
    words = decodeWords(bytes("words.bin"));
    graph = decodeGraph(bytes("graph.bin"));
    metrics = decodeMetrics(bytes("metrics.bin"));
  });
  const id = (w: string) => words.find(w);
  const names = (ids: number[]) => ids.map((i) => words.word(i));
  const path = (a: string, b: string, skip = false) => {
    const p = shortestPath(graph, id(a), id(b), {
      skipFunctionWords: skip ? metrics : undefined,
    });
    return p && names(p);
  };

  it("lists what defines a word and what it helps define", () => {
    const sun = neighbours(graph, metrics, id("sun"));
    expect(names(sun.defined).sort()).toEqual(["light", "sky", "star"]);
    expect(names(sun.helps).sort()).toEqual([
      "moon",
      "sky",
      "star",
      "twilight",
    ]);
    expect(names(sun.mutual).sort()).toEqual(["sky", "star"]);
    for (const list of [sun.defined, sun.helps]) {
      const pr = list.map((v) => metrics.pagerank[v]!);
      expect(pr).toEqual([...pr].sort((a, b) => b - a));
    }
    const dog = neighbours(graph, metrics, id("dog"));
    expect(dog).toEqual({ defined: [], helps: [id("hound")], mutual: [] });
  });

  it("finds shortest paths along definitions", () => {
    expect(path("light", "gloom")).toEqual(["light", "dark", "gloom"]);
    expect(path("dog", "hound")).toEqual(["dog", "hound"]);
    expect(path("of", "moon")).toHaveLength(3);
    expect(path("light", "moon")).toHaveLength(3);
    expect(path("light", "moon")![0]).toBe("light");
    expect(path("light", "light")).toEqual(["light"]);
  });

  it("returns null when no chain of definitions leads there", () => {
    expect(path("gloom", "light")).toBe(null);
    expect(path("light", "dog")).toBe(null);
    expect(path("dog", "light")).toBe(null);
    expect(path("twilight", "sun")).toBe(null);
  });

  it("keeps function words as endpoints when skipping them", () => {
    expect(path("of", "gloom", true)).toEqual(["of", "gloom"]);
    expect(path("bright", "of", true)).toBe(null);
    expect(path("light", "moon", true)).toHaveLength(3);
  });

  it("describes a word by band, flags, depth and loop length", () => {
    const text = (w: string) => {
      const nb = neighbours(graph, metrics, id(w));
      return describeWord(metrics, id(w), {
        defined: nb.defined.length,
        helps: nb.helps.length,
        mutual: nb.mutual.length,
      });
    };
    expect(text("sun")).toBe(
      "In the core. Defined by 3 words, helps define 4. 2 of them both define it and are defined by it. The shortest definition loop through it is 2 words long.",
    );
    expect(text("sky")).toBe(
      "In the core. Defined by 2 words, helps define 3. 2 of them both define it and are defined by it. Its definition uses the word itself.",
    );
    expect(text("light")).toBe(
      "In the kernel, outside the core. Defined by 1 word, helps define 5. 1 of them both defines it and is defined by it. The shortest definition loop through it is 2 words long.",
    );
    expect(text("dark")).toBe(
      "Outside the kernel, but used to define other words. It is 1 step from the kernel. Defined by 1 word, helps define 1.",
    );
    expect(text("gloom")).toBe(
      "Never used to define another word. It is 1 step from the kernel. Defined by 2 words, helps define 0.",
    );
    expect(text("dog")).toBe(
      "Can't be reached from the kernel. Defined by 0 words, helps define 1.",
    );
  });
});
