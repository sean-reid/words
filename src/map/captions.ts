import { type Rule } from "./geometry";
import { type Collider } from "./labels";

export const CAPTIONS = ["CORE", "KERNEL", "USED", "NEVER USED", "UNREACHABLE"];

// Where each band's caption sits along its rule, in half-turns above the horizontal.
const BASE_ANGLE = [0.42, 0.3, 0.18, 0.06, 0.52];
const SHIFTS = [0, 0.07, -0.07, 0.14, -0.14, 0.21, -0.21, 0.28, -0.28];
const HEIGHT = 12;
const GAP = 6;

export interface Caption {
  band: number;
  text: string;
  left: number;
  y: number;
  w: number;
}

export interface Ring {
  band: number;
  r: number;
}

// Keeps consecutive radii at least `min` apart so a thin band still gets its own line.
export function spreadRadii(rules: Rule[], k: number, min = 1): Ring[] {
  let prev = -Infinity;
  return rules.map(({ band, r }) => {
    const px = Math.max(r * k, prev + min);
    prev = px;
    return { band, r: px };
  });
}

// Angles to try for a caption, nearest to its own first: the fixed shifts, then a sweep of the circle.
const SWEEP = Array.from({ length: 24 }, (_, i) => 0.35 + 0.07 * i);
const OFFSETS = [...SHIFTS, ...SWEEP.flatMap((s) => [s, -s])];
const MARGIN = 4;

// Places every caption on its rule, fully inside the view. A caption that collides, or whose
// spot is off screen, slides along the rule to another angle; one with no free spot is dropped.
export function layoutCaptions(
  rings: Ring[],
  at: { cx: number; cy: number; width: number; height: number },
  measure: (text: string) => number,
  collider: Collider,
): Caption[] {
  const out: Caption[] = [];
  const top = MARGIN + HEIGHT / 2;
  const bottom = at.height - top;
  for (const { band, r } of rings) {
    const text = CAPTIONS[band]!;
    const w = measure(text);
    let placed: Caption | undefined;
    for (const shift of OFFSETS) {
      const a = -Math.PI * (BASE_ANGLE[band]! + shift);
      const y = at.cy + r * Math.sin(a);
      if (y < top || y > bottom) continue;
      const px = at.cx + r * Math.cos(a);
      for (const left of [px + GAP, px - GAP - w]) {
        if (left < MARGIN || left + w > at.width - MARGIN) continue;
        if (collider.place({ x: left + w / 2, y, w, h: HEIGHT })) {
          placed = { band, text, left, y, w };
          break;
        }
      }
      if (placed) break;
    }
    if (placed) out.push(placed);
  }
  return out;
}
