import { describe, expect, it } from "vitest";
import type { Graph } from "../../src/data/format";
import { shortestPath } from "../../src/graph/path";

const N = 400_000;
const M = 4_000_000;
const BOUND_MS = 200;

function synthetic(): { g: Graph; flags: Uint8Array } {
  let seed = 1234567;
  const rnd = (k: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * k);
  };
  const src = new Uint32Array(M);
  const dst = new Uint32Array(M);
  const outOff = new Uint32Array(N + 1);
  const inOff = new Uint32Array(N + 1);
  for (let k = 0; k < M; k++) {
    let a = rnd(N);
    let b = rnd(N);
    if (a === b) b = (b + 1) % N;
    // Skew targets toward low ids, like frequent words.
    if (k % 2 === 0) b = Math.floor((b * b) / N);
    if (a === b) a = (a + 1) % N;
    src[k] = a;
    dst[k] = b;
    outOff[a + 1]!++;
    inOff[b + 1]!++;
  }
  for (let v = 0; v < N; v++) {
    outOff[v + 1]! += outOff[v]!;
    inOff[v + 1]! += inOff[v]!;
  }
  const outAdj = new Uint32Array(M);
  const inAdj = new Uint32Array(M);
  const o = outOff.slice(0, N);
  const i = inOff.slice(0, N);
  for (let k = 0; k < M; k++) {
    outAdj[o[src[k]!]!++] = dst[k]!;
    inAdj[i[dst[k]!]!++] = src[k]!;
  }
  const flags = new Uint8Array(N);
  for (let v = 0; v < N; v++) if (rnd(20) === 0) flags[v] = 8;
  return { g: { n: N, m: M, outOff, outAdj, inOff, inAdj }, flags };
}

function farthest(g: Graph, from: number, flags?: Uint8Array) {
  const dist = new Int32Array(g.n).fill(-1);
  const q = new Uint32Array(g.n);
  let h = 0;
  let t = 0;
  dist[from] = 0;
  q[t++] = from;
  let last = from;
  while (h < t) {
    const u = q[h++]!;
    last = u;
    for (let k = g.outOff[u]!; k < g.outOff[u + 1]!; k++) {
      const v = g.outAdj[k]!;
      if (dist[v]! >= 0) continue;
      dist[v] = dist[u]! + 1;
      if (flags && flags[v]!) continue;
      q[t++] = v;
    }
  }
  return { to: last, hops: dist[last]! };
}

describe("shortestPath budget on a 400k-node, 4M-edge graph", () => {
  const { g, flags } = synthetic();

  for (const skip of [false, true]) {
    it(`answers a long reachable pair quickly (skip=${skip})`, () => {
      const want = farthest(g, 0, skip ? flags : undefined);
      expect(want.hops).toBeGreaterThanOrEqual(4);
      const opts = skip ? { skipFunctionWords: { flags } } : {};
      shortestPath(g, 1, 2, opts);
      const t0 = performance.now();
      const path = shortestPath(g, 0, want.to, opts);
      const ms = performance.now() - t0;
      console.log(
        `shortestPath skip=${skip}: ${ms.toFixed(2)} ms for ${want.hops} hops`,
      );
      expect(path).not.toBeNull();
      expect(path!.length - 1).toBe(want.hops);
      expect(ms).toBeLessThan(BOUND_MS);
    });
  }
});
