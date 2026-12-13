export const NEIGHBOURHOOD_CAP = 5000;

export function capNote(total: number, cap = NEIGHBOURHOOD_CAP): string | null {
  return total > cap
    ? `The map shows ${cap.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} neighbours.`
    : null;
}

export interface Adjacency {
  order: Uint32Array;
  outOff: Uint32Array;
  outAdj: Uint32Array;
  inOff: Uint32Array;
  inAdj: Uint32Array;
}

export function rankOf(order: Uint32Array): Uint32Array {
  const rank = new Uint32Array(order.length);
  for (let i = 0; i < order.length; i++) rank[order[i]!] = i;
  return rank;
}

// In- and out-neighbours of `id` together, deduplicated, the top `cap` by PageRank.
export function neighbourhood(
  g: Adjacency,
  rank: Uint32Array,
  id: number,
  cap = NEIGHBOURHOOD_CAP,
): number[] {
  const nOut = g.outOff[id + 1]! - g.outOff[id]!;
  const keys = new Uint32Array(nOut + g.inOff[id + 1]! - g.inOff[id]!);
  let c = 0;
  for (let k = g.outOff[id]!; k < g.outOff[id + 1]!; k++) {
    if (g.outAdj[k] !== id) keys[c++] = rank[g.outAdj[k]!]!;
  }
  for (let k = g.inOff[id]!; k < g.inOff[id + 1]!; k++) {
    if (g.inAdj[k] !== id) keys[c++] = rank[g.inAdj[k]!]!;
  }
  const sorted = keys.subarray(0, c).sort();
  const out: number[] = [];
  for (let i = 0; i < c && out.length < cap; i++) {
    if (i === 0 || sorted[i] !== sorted[i - 1]) out.push(g.order[sorted[i]!]!);
  }
  return out;
}
