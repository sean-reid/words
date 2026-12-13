import { describe, expect, it } from "vitest";
import { Collider, labelBudget } from "../../src/map/labels";

describe("Collider", () => {
  it("rejects overlapping boxes and accepts clear ones", () => {
    const c = new Collider(400, 300);
    expect(c.place({ x: 100, y: 100, w: 60, h: 14 })).toBe(true);
    expect(c.place({ x: 130, y: 105, w: 60, h: 14 })).toBe(false);
    expect(c.place({ x: 100, y: 130, w: 60, h: 14 })).toBe(true);
    expect(c.place({ x: 300, y: 100, w: 60, h: 14 })).toBe(true);
  });

  it("keeps a gap between neighbours", () => {
    const c = new Collider(400, 300, 4);
    c.add({ x: 100, y: 100, w: 40, h: 10 });
    expect(c.fits({ x: 143, y: 100, w: 40, h: 10 })).toBe(false);
    expect(c.fits({ x: 145, y: 100, w: 40, h: 10 })).toBe(true);
  });

  it("finds overlaps across grid cell boundaries", () => {
    const c = new Collider(400, 300);
    c.add({ x: 62, y: 62, w: 40, h: 14 });
    expect(c.fits({ x: 80, y: 66, w: 40, h: 14 })).toBe(false);
  });

  it("drops boxes that are off screen", () => {
    const c = new Collider(400, 300);
    expect(c.place({ x: -100, y: 50, w: 40, h: 10 })).toBe(false);
    expect(c.place({ x: 10, y: 50, w: 40, h: 10 })).toBe(true);
    expect(c.place({ x: 450, y: 50, w: 40, h: 10 })).toBe(false);
  });

  it("matches a brute-force packer over many candidates", () => {
    let s = 7;
    const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const boxes = Array.from({ length: 400 }, () => ({
      x: rnd() * 400,
      y: rnd() * 300,
      w: 20 + rnd() * 50,
      h: 14,
    }));
    const c = new Collider(400, 300, 4);
    const kept: typeof boxes = [];
    for (const b of boxes) {
      const clear = kept.every(
        (o) =>
          Math.abs(o.x - b.x) >= (o.w + b.w) / 2 + 4 ||
          Math.abs(o.y - b.y) >= (o.h + b.h) / 2 + 4,
      );
      const inView = b.x + b.w / 2 > 0 && b.x - b.w / 2 < 400;
      expect(c.place(b)).toBe(clear && inView);
      if (clear && inView) kept.push(b);
    }
    expect(kept.length).toBeGreaterThan(20);
  });
});

describe("labelBudget", () => {
  it("lets a small map carry every word the screen can hold", () => {
    expect(labelBudget(1200, 800, 1, 178)).toBe(
      Math.min(178, Math.round((1200 * 800) / 14000)),
    );
    expect(labelBudget(1200, 800, 1, 90_000)).toBe(22);
    expect(labelBudget(1200, 800, 1, 1000)).toBe(22);
    expect(labelBudget(1200, 800, 1, 5000)).toBe(22);
  });

  it("changes by a few labels between 400 and 401 words", () => {
    const a = labelBudget(1200, 800, 1, 400);
    const b = labelBudget(1200, 800, 1, 401);
    expect(a).toBe(Math.round((1200 * 800) / 14000));
    expect(a - b).toBeLessThanOrEqual(1);
  });

  it("grows with zoom and shrinks on small screens", () => {
    expect(labelBudget(1200, 800, 8)).toBeGreaterThan(
      labelBudget(1200, 800, 1),
    );
    expect(labelBudget(375, 375, 1)).toBeLessThan(labelBudget(1200, 800, 1));
  });
});
