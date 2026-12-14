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

const VIEWS: readonly SetDef[] = [
  {
    key: "cycle",
    name: "Longest shortest loop",
    bands: 0,
    flags: 0,
    count: () => 0,
  },
  {
    key: "islands",
    name: "Islands",
    bands: 0,
    flags: 0,
    accent: true,
    count: () => 0,
  },
  {
    key: "island",
    name: "Island",
    bands: 0,
    flags: 0,
    accent: true,
    count: () => 0,
  },
];

export function findSet(key: string | null): SetDef | null {
  return [...SETS, ...VIEWS].find((s) => s.key === key) ?? null;
}

export interface Selection {
  set: SetDef;
  /** A word in the island, for the island view. */
  word: string | null;
}

export function parseSelection(search: string): Selection | null {
  const q = new URLSearchParams(search);
  const set = findSet(q.get("set"));
  if (!set) return null;
  if (set.key !== "island") return { set, word: null };
  const word = q.get("w");
  return word ? { set, word } : null;
}

export const sameSelection = (a: Selection | null, b: Selection | null) =>
  a?.set === b?.set && a?.word === b?.word;

/** Whether the set can hold words of this band; flag sets live in the kernel, bands 0 and 1. */
export const spansBand = (s: SetDef, band: number): boolean =>
  ((s.bands >> band) & 1) === 1 || (s.flags !== 0 && band <= 1);

/** Sets the bar can show as a part of itself; the cycle and the islands cut across it. */
export const fadesBar = (s: SetDef): boolean => s.bands !== 0 || s.flags !== 0;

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

export function setSearch(key: string | null, word: string | null = null) {
  if (!key) return "";
  const q = new URLSearchParams({ set: key });
  if (word) q.set("w", word);
  return `?${q}`;
}
