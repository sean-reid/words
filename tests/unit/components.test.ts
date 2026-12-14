import { describe, expect, it } from "vitest";
import {
  componentsOf,
  groupBy,
  weakComponents,
} from "../../src/graph/components";
import { encodeGraph } from "./encode-graph";

// 0 -> 1 -> 2 <- 3 is one group of four; 4 <-> 5 and 6 -> 7 are two; 8 is alone.
const edges: [number, number][] = [
  [0, 1],
  [1, 2],
  [3, 2],
  [4, 5],
  [5, 4],
  [6, 7],
];

describe("weak components", () => {
  const g = encodeGraph(9, edges);

  it("follows links in either direction", () => {
    const { label } = weakComponents(g);
    expect(new Set([label[0], label[1], label[2], label[3]]).size).toBe(1);
    expect(label[4]).toBe(label[5]);
    expect(label[6]).toBe(label[7]);
    expect(new Set([label[0], label[4], label[6], label[8]]).size).toBe(4);
  });

  it("numbers the largest group 0 and orders the rest by size then id", () => {
    const { label, sizes } = weakComponents(g);
    expect(Array.from(sizes)).toEqual([4, 2, 2, 1]);
    expect(label[0]).toBe(0);
    expect(label[4]).toBe(1);
    expect(label[6]).toBe(2);
    expect(label[8]).toBe(3);
  });

  it("groups members in the given order", () => {
    const c = weakComponents(g);
    const { off, ids } = groupBy(
      c,
      Uint32Array.from([8, 7, 6, 5, 4, 3, 2, 1, 0]),
    );
    expect(Array.from(ids.subarray(off[0], off[1]))).toEqual([3, 2, 1, 0]);
    expect(Array.from(ids.subarray(off[2], off[3]))).toEqual([7, 6]);
    expect(Array.from(ids.subarray(off[3], off[4]))).toEqual([8]);
  });

  it("handles an empty graph and a graph of loose words", () => {
    expect(weakComponents(encodeGraph(0, [])).sizes.length).toBe(0);
    expect(Array.from(weakComponents(encodeGraph(3, [])).sizes)).toEqual([
      1, 1, 1,
    ]);
  });

  it("computes a graph once", () => {
    expect(componentsOf(g)).toBe(componentsOf(g));
  });

  it("is fast on 200,000 words", () => {
    const n = 200_000;
    const big: [number, number][] = [];
    let x = 12345;
    const next = () => {
      x = (x + 0x6d2b79f5) >>> 0;
      let t = Math.imul(x ^ (x >>> 15), x | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) % n;
    };
    for (let i = 0; i < 4 * n; i++) big.push([next(), next()]);
    const bigGraph = encodeGraph(n, big);
    const t = performance.now();
    const { sizes } = weakComponents(bigGraph);
    const ms = performance.now() - t;
    console.log(
      `weak components, ${n} nodes, ${big.length} edges: ${ms.toFixed(0)} ms`,
    );
    expect(sizes[0]).toBeGreaterThan(n / 2);
    expect(ms).toBeLessThan(2000);
  });
});
