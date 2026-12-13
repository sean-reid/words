import type { Graph, Metrics } from "../data/format";

export interface PathOptions {
  skipFunctionWords?: Pick<Metrics, "flags">;
}

const FUNCTION_WORD = 8;

interface Scratch {
  stamp: Uint32Array;
  side: Uint8Array;
  dist: Uint32Array;
  parent: Int32Array;
  queue: Uint32Array;
  gen: number;
}

const scratch = new WeakMap<Graph, Scratch>();

function scratchFor(g: Graph): Scratch {
  let s = scratch.get(g);
  if (!s) {
    s = {
      stamp: new Uint32Array(g.n),
      side: new Uint8Array(g.n),
      dist: new Uint32Array(g.n),
      parent: new Int32Array(g.n),
      queue: new Uint32Array(g.n),
      gen: 0,
    };
    scratch.set(g, s);
  }
  return s;
}

// A path from A to B means A helps define something that helps define ... B.
// Bidirectional BFS: whole levels, always from the smaller frontier.
export function shortestPath(
  g: Graph,
  from: number,
  to: number,
  opts: PathOptions = {},
): number[] | null {
  if (from === to) return [from];
  const flags = opts.skipFunctionWords?.flags;
  const s = scratchFor(g);
  if (++s.gen === 0xffffffff) {
    s.stamp.fill(0);
    s.gen = 1;
  }
  const { stamp, side, dist, parent, queue, gen } = s;
  // Forward nodes fill the queue from the front, backward ones from the back.
  let fHead = 0;
  let fTail = 0;
  let bHead = g.n;
  let bTail = g.n;
  const mark = (v: number, sd: number, d: number, par: number) => {
    stamp[v] = gen;
    side[v] = sd;
    dist[v] = d;
    parent[v] = par;
  };
  mark(from, 1, 0, -1);
  mark(to, 2, 0, -1);
  queue[fTail++] = from;
  queue[--bTail] = to;

  while (fHead < fTail && bHead > bTail) {
    const forward = fTail - fHead <= bHead - bTail;
    let best = -1;
    let meetF = -1;
    let meetB = -1;
    const meet = (u: number, v: number) => {
      const sum = dist[u]! + 1 + dist[v]!;
      if (best < 0 || sum < best) {
        best = sum;
        meetF = u;
        meetB = v;
      }
    };
    if (forward) {
      for (const end = fTail; fHead < end; fHead++) {
        const u = queue[fHead]!;
        for (let k = g.outOff[u]!; k < g.outOff[u + 1]!; k++) {
          const v = g.outAdj[k]!;
          if (stamp[v] !== gen) {
            if (best >= 0 || (flags && v !== to && flags[v]! & FUNCTION_WORD)) {
              continue;
            }
            mark(v, 1, dist[u]! + 1, u);
            queue[fTail++] = v;
          } else if (side[v] === 2) meet(u, v);
        }
      }
    } else {
      for (const end = bTail; bHead > end;) {
        const v = queue[--bHead]!;
        for (let k = g.inOff[v]!; k < g.inOff[v + 1]!; k++) {
          const u = g.inAdj[k]!;
          if (stamp[u] !== gen) {
            if (
              best >= 0 ||
              (flags && u !== from && flags[u]! & FUNCTION_WORD)
            ) {
              continue;
            }
            mark(u, 2, dist[v]! + 1, v);
            queue[--bTail] = u;
          } else if (side[u] === 1) meet(u, v);
        }
      }
    }
    if (best >= 0) {
      const path: number[] = [];
      for (let v = meetF; v >= 0; v = parent[v]!) path.push(v);
      path.reverse();
      for (let v = meetB; v >= 0; v = parent[v]!) path.push(v);
      return path;
    }
  }
  return null;
}
