export const BANDS = 5;
export const MAX_ZOOM = 64;
const U16 = 65535;
const CENTRE = 0.5;
const FIT = 0.92;

export interface Rings {
  inner: Float64Array;
  outer: Float64Array;
  count: Uint32Array;
}

export function ringRadii(xy: Uint16Array, band: Uint8Array): Rings {
  const inner = new Float64Array(BANDS).fill(Infinity);
  const outer = new Float64Array(BANDS);
  const count = new Uint32Array(BANDS);
  const c = U16 / 2;
  for (let i = 0; i < band.length; i++) {
    const b = band[i]!;
    const dx = xy[2 * i]! - c;
    const dy = xy[2 * i + 1]! - c;
    const r = Math.sqrt(dx * dx + dy * dy);
    if (r < inner[b]!) inner[b] = r;
    if (r > outer[b]!) outer[b] = r;
    count[b]!++;
  }
  for (let b = 0; b < BANDS; b++) {
    inner[b] = count[b] ? inner[b]! / U16 : NaN;
    outer[b] = count[b] ? outer[b]! / U16 : NaN;
  }
  return { inner, outer, count };
}

export interface Rule {
  band: number;
  r: number;
}

const EDGE_PAD = 0.004;

export const MIN_BAND_SHARE = 0.01;

// One rule per non-empty band; the outermost band folds into the band inside it when it holds under 1% of the nodes.
export function ruleRadii(rings: Rings): Rule[] {
  const total = rings.count.reduce((a, c) => a + c, 0);
  const big: number[] = [];
  for (let b = 0; b < BANDS; b++) {
    const thin = b === BANDS - 1 && rings.count[b]! < total * MIN_BAND_SHARE;
    if (rings.count[b] && !thin) big.push(b);
  }
  return big.map((b, k) => {
    const next = big[k + 1] ?? BANDS;
    let outer = rings.outer[b]!;
    for (let m = b + 1; m < next; m++) {
      if (rings.count[m]) outer = Math.max(outer, rings.outer[m]!);
    }
    const gap = next === BANDS ? 0 : rings.inner[next]! - outer;
    return { band: b, r: outer + Math.max(gap, EDGE_PAD * 2) / 2 };
  });
}

export interface Grid {
  g: number;
  start: Uint32Array;
  ids: Uint32Array;
  xy: Uint16Array;
}

export function buildGrid(xy: Uint16Array, n: number): Grid {
  const g = Math.max(1, Math.min(1024, Math.ceil(Math.sqrt(n / 4))));
  const cell = (v: number) => Math.min(g - 1, Math.floor((v / 65536) * g));
  const start = new Uint32Array(g * g + 1);
  const at = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const k = cell(xy[2 * i + 1]!) * g + cell(xy[2 * i]!);
    at[i] = k;
    start[k + 1]!++;
  }
  for (let k = 0; k < g * g; k++) start[k + 1]! += start[k]!;
  const fill = start.slice(0, g * g);
  const ids = new Uint32Array(n);
  for (let i = 0; i < n; i++) ids[fill[at[i]!]!++] = i;
  return { g, start, ids, xy };
}

// Nearest node to (ux, uy) within radius r, all in unit coordinates; -1 when none.
export function nearest(grid: Grid, ux: number, uy: number, r: number): number {
  const { g, start, ids, xy } = grid;
  const px = ux * U16;
  const py = uy * U16;
  const pr = r * U16;
  const span = (v: number) => Math.floor((v / 65536) * g);
  const x0 = Math.max(0, span(px - pr));
  const x1 = Math.min(g - 1, span(px + pr));
  const y0 = Math.max(0, span(py - pr));
  const y1 = Math.min(g - 1, span(py + pr));
  let best = -1;
  let bestD = pr * pr;
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const k = cy * g + cx;
      for (let j = start[k]!; j < start[k + 1]!; j++) {
        const id = ids[j]!;
        const dx = xy[2 * id]! - px;
        const dy = xy[2 * id + 1]! - py;
        const d = dx * dx + dy * dy;
        if (d <= bestD) {
          bestD = d;
          best = id;
        }
      }
    }
  }
  return best;
}

// Ids in the grid cells overlapping a rectangle (unit coordinates); null when there are more than `limit`.
export function idsInRect(
  grid: Grid,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  limit: number,
): Uint32Array | null {
  const { g, start, ids } = grid;
  const span = (v: number) =>
    Math.max(0, Math.min(g - 1, Math.floor(v * (U16 / 65536) * g)));
  const x0 = span(u0);
  const x1 = span(u1);
  const y0 = span(v0);
  const y1 = span(v1);
  let count = 0;
  for (let cy = y0; cy <= y1; cy++) {
    count += start[cy * g + x1 + 1]! - start[cy * g + x0]!;
    if (count > limit) return null;
  }
  const out = new Uint32Array(count);
  let at = 0;
  for (let cy = y0; cy <= y1; cy++) {
    const a = start[cy * g + x0]!;
    const b = start[cy * g + x1 + 1]!;
    out.set(ids.subarray(a, b), at);
    at += b - a;
  }
  return out;
}

export interface View {
  x: number;
  y: number;
  z: number;
}

export const FOCUS_ZOOM = 5;
const FOCUS_WORDS = 60;

// The zoom for opening a word: at least FOCUS_ZOOM on a large map, but never so tight that
// fewer than FOCUS_WORDS words (at an even spread) stay on screen. Never below the current zoom.
export const focusZoom = (current: number, n: number): number =>
  Math.max(
    current,
    Math.min(FOCUS_ZOOM, Math.max(1, Math.sqrt(n / FOCUS_WORDS))),
  );

export const homeView = (): View => ({ x: CENTRE, y: CENTRE, z: 1 });

export const baseScale = (w: number, h: number) => Math.min(w, h) * FIT;

export function clampView(v: View): View {
  const z = Math.min(MAX_ZOOM, Math.max(1, v.z));
  const limit = 0.55 * Math.min(1, (z - 1) * 5);
  const dx = v.x - CENTRE;
  const dy = v.y - CENTRE;
  const d = Math.hypot(dx, dy);
  const f = d > limit ? limit / d : 1;
  return { x: CENTRE + dx * f, y: CENTRE + dy * f, z };
}

// The view that frames every point with a margin, never zoomed out past home.
export function fitView(
  pts: [number, number][],
  w: number,
  h: number,
  margin = 0.7,
): View {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const base = baseScale(w, h);
  const zx = (margin * w) / (Math.max(x1 - x0, 1e-6) * base);
  const zy = (margin * h) / (Math.max(y1 - y0, 1e-6) * base);
  return clampView({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.min(zx, zy) });
}

export function toScreen(
  v: View,
  w: number,
  h: number,
  ux: number,
  uy: number,
): [number, number] {
  const k = baseScale(w, h) * v.z;
  return [(ux - v.x) * k + w / 2, (uy - v.y) * k + h / 2];
}

export function toData(
  v: View,
  w: number,
  h: number,
  sx: number,
  sy: number,
): [number, number] {
  const k = baseScale(w, h) * v.z;
  return [(sx - w / 2) / k + v.x, (sy - h / 2) / k + v.y];
}

// Zooms by `factor` keeping the data point under (sx, sy) fixed.
export function zoomAt(
  v: View,
  w: number,
  h: number,
  factor: number,
  sx: number,
  sy: number,
): View {
  const z = Math.min(MAX_ZOOM, Math.max(1, v.z * factor));
  const [ux, uy] = toData(v, w, h, sx, sy);
  const k = baseScale(w, h) * z;
  return clampView({ x: ux - (sx - w / 2) / k, y: uy - (sy - h / 2) / k, z });
}

export function panBy(
  v: View,
  w: number,
  h: number,
  dx: number,
  dy: number,
): View {
  const k = baseScale(w, h) * v.z;
  return clampView({ x: v.x - dx / k, y: v.y - dy / k, z: v.z });
}
