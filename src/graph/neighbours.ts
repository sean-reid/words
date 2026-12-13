import type { Graph, Metrics } from "../data/format";

export interface Neighbours {
  defined: number[];
  helps: number[];
  mutual: number[];
}

function ranked(adj: Uint32Array, from: number, to: number, pr: Float32Array) {
  return Array.from(adj.subarray(from, to)).sort(
    (a, b) => pr[b]! - pr[a]! || a - b,
  );
}

// `defined` are the words that define id, `helps` the words id helps define.
export function neighbours(
  g: Graph,
  m: Pick<Metrics, "pagerank">,
  id: number,
): Neighbours {
  const defined = ranked(g.inAdj, g.inOff[id]!, g.inOff[id + 1]!, m.pagerank);
  const helps = ranked(g.outAdj, g.outOff[id]!, g.outOff[id + 1]!, m.pagerank);
  const definers = new Set(defined);
  return { defined, helps, mutual: helps.filter((v) => definers.has(v)) };
}
