import type { Meta } from "./data";

export interface SetDef {
  key: string;
  name: string;
  note?: string;
  /** Bit i set: band i belongs to the set. */
  bands: number;
  /** Flag bits that put a word in the set. */
  flags: number;
  /** Drawn in the accent colour on the map. */
  accent?: boolean;
  count(meta: Meta): number;
}

export const FUNCTION_WORD = 8;
export const PAGE = 200;

export const SETS: readonly SetDef[] = [
  {
    key: "grounding",
    name: "Grounding set",
    bands: 0,
    flags: 4,
    accent: true,
    count: (m) => m.grounding_set,
  },
  { key: "core", name: "Core", bands: 1, flags: 0, count: (m) => m.bands[0]! },
  {
    key: "kernel",
    name: "Kernel",
    note: "includes the core",
    bands: 0,
    flags: 1,
    count: (m) => m.kernel,
  },
  {
    key: "kernel-rest",
    name: "Rest of kernel",
    bands: 2,
    flags: 0,
    count: (m) => m.bands[1]!,
  },
  {
    key: "used",
    name: "Used",
    bands: 4,
    flags: 0,
    count: (m) => m.bands[2]!,
  },
  {
    key: "never-used",
    name: "Never used",
    bands: 8,
    flags: 0,
    count: (m) => m.bands[3]!,
  },
  {
    key: "unreachable",
    name: "Unreachable",
    bands: 16,
    flags: 0,
    count: (m) => m.bands[4]!,
  },
];

export function findSet(key: string | null): SetDef | null {
  return SETS.find((s) => s.key === key) ?? null;
}

export function parseSet(search: string): SetDef | null {
  return findSet(new URLSearchParams(search).get("set"));
}

export const inSet = (s: SetDef, band: number, flags: number): boolean =>
  ((s.bands >> band) & 1) === 1 || (flags & s.flags) !== 0;

export function members(
  s: SetDef,
  order: Uint32Array,
  band: Uint8Array,
  flags: Uint8Array,
  hideFunction: boolean,
): { ids: Uint32Array; hidden: number } {
  const ids = new Uint32Array(order.length);
  let n = 0;
  let hidden = 0;
  for (const id of order) {
    const f = flags[id]!;
    if (!inSet(s, band[id]!, f)) continue;
    if (hideFunction && f & FUNCTION_WORD) hidden++;
    else ids[n++] = id;
  }
  return { ids: ids.slice(0, n), hidden };
}

export const setSearch = (key: string | null): string =>
  key ? `?set=${encodeURIComponent(key)}` : "";
