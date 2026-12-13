import { describe, expect, it } from "vitest";
import { decodeGraph } from "../../src/data/format";
import {
  NEIGHBOURHOOD_CAP,
  capNote,
  neighbourhood,
  rankOf,
} from "../../src/map/neighbourhood";

// Builds a graph from edges, going through the real decoder (varint adjacency, derived in-lists).
function graph(n: number, edges: [number, number][]) {
  const bytes: number[] = [];
  const varint = (x: number) => {
    while (x >= 0x80) {
      bytes.push((x & 0x7f) | 0x80);
      x >>>= 7;
    }
    bytes.push(x);
  };
  const out: number[][] = Array.from({ length: n }, () => []);
  for (const [u, v] of [...edges].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    out[u]!.push(v);
  }
  for (const list of out) {
    varint(list.length);
    let prev = 0;
    for (const v of list) {
      varint(v - prev);
      prev = v;
    }
  }
  const buf = new ArrayBuffer(12 + bytes.length);
  const dv = new DataView(buf);
  new Uint8Array(buf, 0, 4).set([..."WGG1"].map((c) => c.charCodeAt(0)));
  dv.setUint32(4, n, true);
  dv.setUint32(8, edges.length, true);
  new Uint8Array(buf, 12).set(bytes);
  return decodeGraph(buf);
}

describe("neighbourhood", () => {
  it("joins in- and out-neighbours, drops the node and duplicates, ranks by PageRank", () => {
    const g = graph(6, [
      [0, 1],
      [1, 0],
      [0, 2],
      [3, 0],
      [0, 0],
      [4, 5],
    ]);
    const order = Uint32Array.from([5, 3, 2, 1, 0, 4]);
    const got = neighbourhood({ ...g, order }, rankOf(order), 0);
    expect(got).toEqual([3, 2, 1]);
  });

  it("keeps only the top of a very large neighbourhood", () => {
    const n = 20000;
    const edges: [number, number][] = [];
    for (let v = 1; v < n; v++) edges.push([0, v]);
    for (let v = 1; v < n; v += 2) edges.push([v, 0]);
    const g = graph(n, edges);
    const order = Uint32Array.from({ length: n }, (_, i) => n - 1 - i);
    const got = neighbourhood({ ...g, order }, rankOf(order), 0);
    expect(got.length).toBe(NEIGHBOURHOOD_CAP);
    expect(got[0]).toBe(n - 1);
    expect(got.at(-1)).toBe(n - NEIGHBOURHOOD_CAP);
    expect(new Set(got).size).toBe(got.length);
  });

  it("returns nothing for an isolated node", () => {
    const g = graph(3, [[1, 2]]);
    const order = Uint32Array.from([0, 1, 2]);
    expect(neighbourhood({ ...g, order }, rankOf(order), 0)).toEqual([]);
  });
});

describe("capNote", () => {
  it("is silent at or under the cap", () => {
    expect(capNote(NEIGHBOURHOOD_CAP)).toBeNull();
    expect(capNote(3)).toBeNull();
  });

  it("states the cap and the real count", () => {
    expect(capNote(12431)).toBe("The map shows 5,000 of 12,431 neighbours.");
    expect(capNote(11, 10)).toBe("The map shows 10 of 11 neighbours.");
  });
});
