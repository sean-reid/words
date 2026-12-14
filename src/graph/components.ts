import type { Graph } from "../data/format";

export interface Components {
  /** Component index per node, 0 the largest, then by size, ties by lowest node id. */
  label: Uint32Array;
  /** Node count per component. */
  sizes: Uint32Array;
}

export function weakComponents(g: Graph): Components {
  const { n } = g;
  const parent = new Uint32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  for (let u = 0; u < n; u++) {
    for (let e = g.outOff[u]!; e < g.outOff[u + 1]!; e++) {
      const a = find(u);
      const b = find(g.outAdj[e]!);
      if (a !== b) parent[a < b ? b : a] = a < b ? a : b;
    }
  }
  const size = new Uint32Array(n);
  for (let i = 0; i < n; i++) size[find(i)]!++;
  const roots: number[] = [];
  for (let i = 0; i < n; i++) if (parent[i] === i) roots.push(i);
  roots.sort((a, b) => size[b]! - size[a]! || a - b);
  const index = new Uint32Array(n);
  const sizes = new Uint32Array(roots.length);
  roots.forEach((r, k) => {
    index[r] = k;
    sizes[k] = size[r]!;
  });
  const label = new Uint32Array(n);
  for (let i = 0; i < n; i++) label[i] = index[find(i)]!;
  return { label, sizes };
}

export interface Groups {
  /** Members of component c are ids[off[c] .. off[c + 1]], in the order given. */
  off: Uint32Array;
  ids: Uint32Array;
}

export function groupBy(c: Components, order: Uint32Array): Groups {
  const off = new Uint32Array(c.sizes.length + 1);
  for (let k = 0; k < c.sizes.length; k++) off[k + 1] = off[k]! + c.sizes[k]!;
  const at = off.slice(0, c.sizes.length);
  const ids = new Uint32Array(order.length);
  for (const id of order) ids[at[c.label[id]!]!++] = id;
  return { off, ids };
}

const cache = new WeakMap<Graph, Components>();

export function componentsOf(g: Graph): Components {
  let c = cache.get(g);
  if (!c) cache.set(g, (c = weakComponents(g)));
  return c;
}
