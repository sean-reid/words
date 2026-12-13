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

// Places every caption on its rule. A caption that collides slides along the rule to another
// angle; one that cannot fit anywhere is drawn at its own angle anyway, as long as it is on screen.
export function layoutCaptions(
  rings: Ring[],
  at: { cx: number; cy: number; width: number; height: number },
  measure: (text: string) => number,
  collider: Collider,
): Caption[] {
  const out: Caption[] = [];
  for (const { band, r } of rings) {
    const text = CAPTIONS[band]!;
    const w = measure(text);
    const candidates = SHIFTS.map((shift) => {
      const a = -Math.PI * (BASE_ANGLE[band]! + shift);
      const px = at.cx + r * Math.cos(a);
      const y = at.cy + r * Math.sin(a);
      const right = px + GAP + w < at.width - 4;
      const left = Math.max(
        4,
        Math.min(at.width - 4 - w, right ? px + GAP : px - GAP - w),
      );
      return { left, y, box: { x: left + w / 2, y, w, h: HEIGHT } };
    });
    const fit = candidates.find((c) => collider.place(c.box));
    const chosen =
      fit ?? (collider.inView(candidates[0]!.box) ? candidates[0] : undefined);
    if (!chosen) continue;
    if (!fit) collider.add(chosen.box);
    out.push({ band, text, left: chosen.left, y: chosen.y, w });
  }
  return out;
}
