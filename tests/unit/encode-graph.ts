import { decodeGraph } from "../../src/data/format";

// Builds a graph from edges, going through the real decoder (varint adjacency, derived in-lists).
export function encodeGraph(n: number, edges: [number, number][]) {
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
