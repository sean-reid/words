import { describe, expect, it } from "vitest";
import { CAPTIONS, layoutCaptions, spreadRadii } from "../../src/map/captions";
import { ringRadii, ruleRadii } from "../../src/map/geometry";
import { Collider } from "../../src/map/labels";

// Band shares of Wiktionary's layout (39717, 4567, 75061, 329720, 130 nodes), scaled down.
const COUNTS = [397, 46, 751, 3297, 1];

// Concentric annuli with area proportional to the counts and a small gutter, like the tool's rings.
function wiktionaryLike() {
  const total = COUNTS.reduce((a, c) => a + c, 0);
  const gutter = 0.004;
  const xy: number[] = [];
  const band: number[] = [];
  let area = 0;
  COUNTS.forEach((count, b) => {
    const r0 = Math.sqrt(area / total) * 0.5 + (b ? gutter : 0);
    area += count;
    const r1 = Math.sqrt(area / total) * 0.5;
    for (let i = 0; i < count; i++) {
      const f = (i + 0.5) / count;
      const r = Math.sqrt(r0 * r0 + f * (r1 * r1 - r0 * r0));
      const a = i * 2.399963;
      xy.push(
        Math.round((0.5 + r * Math.cos(a)) * 65535),
        Math.round((0.5 + r * Math.sin(a)) * 65535),
      );
      band.push(b);
    }
  });
  return { xy: new Uint16Array(xy), band: new Uint8Array(band) };
}

const mono = (px: number) => (text: string) => text.length * px * 0.6;

describe("ring captions", () => {
  const { xy, band } = wiktionaryLike();
  const rules = ruleRadii(ringRadii(xy, band));

  it("keeps a rule for each of the four large bands", () => {
    expect(rules.map((r) => r.band)).toEqual([0, 1, 2, 3]);
  });

  for (const [width, height, size, compact] of [
    [375, 740, 345, true],
    [768, 1024, 706, false],
    [1440, 900, 828, false],
  ] as const) {
    it(`places all four captions apart at ${width}px`, () => {
      const rings = spreadRadii(rules, size);
      const collider = new Collider(width, height);
      const caps = layoutCaptions(
        rings,
        { cx: width / 2, cy: height / 2, width, height },
        mono(compact ? 9 : 10.5),
        collider,
      );
      expect(caps.map((c) => c.text)).toEqual(CAPTIONS.slice(0, 4));
      for (const c of caps) {
        expect(c.left).toBeGreaterThanOrEqual(4);
        expect(c.left + c.w).toBeLessThanOrEqual(width - 4);
      }
      for (let i = 0; i < caps.length; i++) {
        for (let j = i + 1; j < caps.length; j++) {
          const a = caps[i]!;
          const b = caps[j]!;
          const apartX = a.left + a.w <= b.left || b.left + b.w <= a.left;
          expect(apartX || Math.abs(a.y - b.y) >= 12).toBe(true);
        }
      }
    });
  }

  it("slides a caption along its rule when the first spot is taken", () => {
    const rings = [
      { band: 0, r: 100 },
      { band: 1, r: 101 },
    ];
    const at = { cx: 200, cy: 300, width: 400, height: 600 };
    const caps = layoutCaptions(rings, at, mono(10), new Collider(400, 600));
    expect(caps).toHaveLength(2);
    const [a, b] = caps as [(typeof caps)[0], (typeof caps)[0]];
    expect(
      Math.abs(a.y - b.y) >= 12 ||
        a.left + a.w <= b.left ||
        b.left + b.w <= a.left,
    ).toBe(true);
  });

  it("drops a caption that fits nowhere instead of drawing over another", () => {
    const collider = new Collider(400, 600);
    collider.add({ x: 200, y: 300, w: 400, h: 600 });
    const caps = layoutCaptions(
      [{ band: 0, r: 100 }],
      { cx: 200, cy: 300, width: 400, height: 600 },
      mono(10),
      collider,
    );
    expect(caps).toEqual([]);
  });

  for (const [width, height, size] of [
    [375, 740, 345],
    [1440, 900, 828],
  ] as const) {
    it(`keeps captions inside the view and apart at every zoom at ${width}px`, () => {
      for (const z of [1, 2, 3.5, 5, 8, 16, 32, 64]) {
        for (const [dx, dy] of [
          [0, 0],
          [0.3, -0.2],
          [-0.4, 0.4],
          [0.6, 0.1],
        ] as [number, number][]) {
          const rings = spreadRadii(rules, size * z);
          const caps = layoutCaptions(
            rings,
            {
              cx: width / 2 + dx * size * z,
              cy: height / 2 + dy * size * z,
              width,
              height,
            },
            mono(10.5),
            new Collider(width, height),
          );
          const bands = caps.map((c) => c.band);
          expect(bands).toEqual([...bands].sort((a, b) => a - b));
          for (const c of caps) {
            expect(c.left).toBeGreaterThanOrEqual(4);
            expect(c.left + c.w).toBeLessThanOrEqual(width - 4);
            expect(c.y - 6).toBeGreaterThanOrEqual(0);
            expect(c.y + 6).toBeLessThanOrEqual(height);
          }
          for (let i = 0; i < caps.length; i++) {
            for (let j = i + 1; j < caps.length; j++) {
              const a = caps[i]!;
              const b = caps[j]!;
              const apartX = a.left + a.w <= b.left || b.left + b.w <= a.left;
              expect(apartX || Math.abs(a.y - b.y) >= 12).toBe(true);
            }
          }
        }
      }
    });
  }

  it("puts a caption on its own ring, wherever the ring is in view", () => {
    const at = { cx: -300, cy: 300, width: 400, height: 600 };
    const caps = layoutCaptions(
      [{ band: 1, r: 500 }],
      at,
      mono(10),
      new Collider(400, 600),
    );
    expect(caps).toHaveLength(1);
    const c = caps[0]!;
    const onRing = (x: number) =>
      Math.abs(Math.hypot(x - at.cx, c.y - at.cy) - 500);
    expect(Math.min(onRing(c.left - 6), onRing(c.left + c.w + 6))).toBeLessThan(
      1e-6,
    );
  });

  it("drops a caption whose rule is entirely off screen", () => {
    const caps = layoutCaptions(
      [{ band: 0, r: 100 }],
      { cx: -5000, cy: -5000, width: 400, height: 600 },
      mono(10),
      new Collider(400, 600),
    );
    expect(caps).toEqual([]);
  });
});

describe("spreadRadii", () => {
  it("keeps consecutive rules at least a pixel apart", () => {
    const out = spreadRadii(
      [
        { band: 0, r: 0.2 },
        { band: 1, r: 0.2004 },
        { band: 2, r: 0.4 },
      ],
      100,
    );
    expect(out[1]!.r - out[0]!.r).toBeGreaterThanOrEqual(1);
    expect(out[2]!.r).toBeCloseTo(40, 9);
  });
});
