import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeGraph, decodeMetrics } from "../../src/data/format";
import { shortestPath } from "../../src/graph/path";

// WORDGRAPH_TIMING_OUT=<dir of real wordgraph output> npx vitest run tests/unit/path-timing.test.ts
const dir = process.env.WORDGRAPH_TIMING_OUT;

function load(file: string): ArrayBuffer {
  const b = readFileSync(join(dir!, file));
  return b.buffer.slice(
    b.byteOffset,
    b.byteOffset + b.byteLength,
  ) as ArrayBuffer;
}

const pct = (xs: number[], p: number) =>
  [...xs].sort((a, b) => a - b)[Math.floor(p * (xs.length - 1))]!;

describe.skipIf(!dir)("shortestPath timing on real output", () => {
  it("answers 200 random pairs", () => {
    const g = decodeGraph(load("graph.bin"));
    const metrics = decodeMetrics(load("metrics.bin"));
    let seed = 42;
    const rnd = (k: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % k;
    };
    const sources: number[] = [];
    const targets: number[] = [];
    for (let v = 0; v < g.n; v++) {
      if (metrics.band[v]! <= 2) {
        sources.push(v);
        targets.push(v);
      }
    }
    for (const [label, skip] of [
      ["uniform", false],
      ["uniform", true],
      ["used", false],
      ["used", true],
    ] as const) {
      const opts = skip ? { skipFunctionWords: metrics } : {};
      const all: number[] = [];
      const found: number[] = [];
      let hits = 0;
      for (let i = 0; i < 200; i++) {
        const uniform = label === "uniform";
        const from = uniform ? rnd(g.n) : sources[rnd(sources.length)]!;
        const to = uniform ? rnd(g.n) : targets[rnd(targets.length)]!;
        const t0 = performance.now();
        const p = shortestPath(g, from, to, opts);
        const ms = performance.now() - t0;
        all.push(ms);
        if (p) {
          hits++;
          found.push(ms);
        }
      }
      console.log(
        `${label} skip=${skip} n=${g.n} found=${hits}/200 all p50=${pct(all, 0.5).toFixed(2)}ms p95=${pct(all, 0.95).toFixed(2)}ms max=${Math.max(...all).toFixed(2)}ms; found p50=${pct(found, 0.5).toFixed(2)}ms p95=${pct(found, 0.95).toFixed(2)}ms`,
      );
      expect(pct(all, 0.95)).toBeLessThan(50);
    }
  });
});
