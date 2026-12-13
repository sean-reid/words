import { describe, expect, it } from "vitest";
import {
  MAX_ZOOM,
  baseScale,
  buildGrid,
  idsInRect,
  clampView,
  fitView,
  focusZoom,
  homeView,
  nearest,
  panBy,
  ringRadii,
  ruleRadii,
  toData,
  toScreen,
  zoomAt,
} from "../../src/map/geometry";

const q = (u: number) => Math.round(u * 65535);

// Points on circles around the centre, one circle per band radius (unit coordinates).
function onRings(spec: [band: number, r: number][]) {
  const xy: number[] = [];
  const band: number[] = [];
  for (const [b, r] of spec) {
    for (const a of [0, 1.3, 2.9, 4.4]) {
      xy.push(q(0.5 + r * Math.cos(a)), q(0.5 + r * Math.sin(a)));
      band.push(b);
    }
  }
  return { xy: new Uint16Array(xy), band: new Uint8Array(band) };
}

describe("ringRadii", () => {
  it("finds each band's radial extent around the centre", () => {
    const a = onRings([
      [0, 0.1],
      [0, 0.2],
      [1, 0.25],
      [1, 0.3],
      [3, 0.4],
      [3, 0.48],
    ]);
    const r = ringRadii(a.xy, a.band);
    expect(r.inner[0]).toBeCloseTo(0.1, 3);
    expect(r.outer[0]).toBeCloseTo(0.2, 3);
    expect(r.inner[1]).toBeCloseTo(0.25, 3);
    expect(r.outer[3]).toBeCloseTo(0.48, 3);
    expect([...r.count]).toEqual([8, 8, 0, 8, 0]);
    expect(r.outer[2]).toBeNaN();
  });

  it("puts each rule in the gutter and skips empty bands", () => {
    const a = onRings([
      [0, 0.2],
      [1, 0.3],
      [3, 0.4],
    ]);
    const rules = ruleRadii(ringRadii(a.xy, a.band));
    expect(rules.map((x) => x.band)).toEqual([0, 1, 3]);
    expect(rules[0]!.r).toBeCloseTo(0.25, 3);
    expect(rules[1]!.r).toBeCloseTo(0.35, 3);
    expect(rules[2]!.r).toBeGreaterThan(0.4);
    expect(rules[2]!.r).toBeLessThan(0.41);
  });
});

describe("ruleRadii small bands", () => {
  const ring = (band: number, r: number, count: number) => {
    const xy: number[] = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * 2 * Math.PI;
      xy.push(q(0.5 + r * Math.cos(a)), q(0.5 + r * Math.sin(a)));
    }
    return { xy, band: new Array<number>(count).fill(band) };
  };
  const rings = (parts: ReturnType<typeof ring>[]) =>
    ringRadii(
      new Uint16Array(parts.flatMap((p) => p.xy)),
      new Uint8Array(parts.flatMap((p) => p.band)),
    );

  it("gives the outermost band no rule of its own under 1% of the nodes", () => {
    const r = rings([ring(0, 0.2, 500), ring(3, 0.4, 500), ring(4, 0.46, 9)]);
    const rules = ruleRadii(r);
    expect(rules.map((x) => x.band)).toEqual([0, 3]);
    expect(rules[1]!.r).toBeGreaterThan(0.46);
  });

  it("keeps the rule of any other band however thin", () => {
    const r = rings([ring(1, 0.2, 500), ring(2, 0.3, 5), ring(3, 0.4, 500)]);
    expect(ruleRadii(r).map((x) => x.band)).toEqual([1, 2, 3]);
  });

  it("keeps a band at exactly 1%", () => {
    const r = rings([ring(0, 0.2, 99), ring(4, 0.45, 1)]);
    expect(ruleRadii(r).map((x) => x.band)).toEqual([0, 4]);
  });
});

describe("picking grid", () => {
  const pts = [
    [0.1, 0.1],
    [0.12, 0.1],
    [0.9, 0.9],
    [0.5, 0.5],
    [1, 1],
    [0, 0],
  ];
  const xy = new Uint16Array(pts.flatMap(([x, y]) => [q(x!), q(y!)]));
  const grid = buildGrid(xy, pts.length);

  it("returns the nearest node within the radius", () => {
    expect(nearest(grid, 0.118, 0.1, 0.05)).toBe(1);
    expect(nearest(grid, 0.105, 0.1, 0.05)).toBe(0);
    expect(nearest(grid, 0.5, 0.505, 0.01)).toBe(3);
  });

  it("returns -1 when nothing is in range", () => {
    expect(nearest(grid, 0.3, 0.7, 0.05)).toBe(-1);
  });

  it("covers the corners of the box", () => {
    expect(nearest(grid, 1, 1, 0.001)).toBe(4);
    expect(nearest(grid, 0, 0, 0.001)).toBe(5);
  });

  it("agrees with a brute-force scan on random data", () => {
    let s = 12345;
    const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const n = 5000;
    const a = new Uint16Array(2 * n).map(() => Math.floor(rnd() * 65536));
    const g = buildGrid(a, n);
    for (let t = 0; t < 200; t++) {
      const ux = rnd();
      const uy = rnd();
      const r = 0.02;
      let best = -1;
      let bd = (r * 65535) ** 2;
      for (let i = 0; i < n; i++) {
        const d =
          (a[2 * i]! - ux * 65535) ** 2 + (a[2 * i + 1]! - uy * 65535) ** 2;
        if (d <= bd) {
          bd = d;
          best = i;
        }
      }
      expect(nearest(g, ux, uy, r)).toBe(best);
    }
  });
});

describe("idsInRect", () => {
  const n = 4000;
  let s = 99;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const xy = new Uint16Array(2 * n).map(() => Math.floor(rnd() * 65536));
  const grid = buildGrid(xy, n);

  it("returns every node inside the rectangle", () => {
    const [u0, v0, u1, v1] = [0.2, 0.3, 0.45, 0.4];
    const got = new Set(idsInRect(grid, u0, v0, u1, v1, n)!);
    for (let i = 0; i < n; i++) {
      const x = xy[2 * i]! / 65535;
      const y = xy[2 * i + 1]! / 65535;
      if (x >= u0 && x <= u1 && y >= v0 && y <= v1)
        expect(got.has(i)).toBe(true);
    }
    expect(got.size).toBeLessThan(n / 4);
  });

  it("gives up above the limit", () => {
    expect(idsInRect(grid, 0, 0, 1, 1, 100)).toBeNull();
    expect(idsInRect(grid, -5, -5, 5, 5, n)!.length).toBe(n);
  });
});

describe("view transform", () => {
  const w = 800;
  const h = 600;

  it("round-trips screen and data coordinates", () => {
    const v = { x: 0.4, y: 0.55, z: 3.2 };
    const [sx, sy] = toScreen(v, w, h, 0.47, 0.61);
    const [ux, uy] = toData(v, w, h, sx, sy);
    expect(ux).toBeCloseTo(0.47, 9);
    expect(uy).toBeCloseTo(0.61, 9);
  });

  it("centres the disk at home and fits it in the short side", () => {
    const v = homeView();
    expect(toScreen(v, w, h, 0.5, 0.5)).toEqual([w / 2, h / 2]);
    const [, top] = toScreen(v, w, h, 0.5, 0);
    expect(top).toBeCloseTo(h / 2 - baseScale(w, h) / 2, 9);
    expect(top).toBeGreaterThan(0);
  });

  it("zooms around the pointer, leaving the point under it fixed", () => {
    const v = { x: 0.5, y: 0.5, z: 2 };
    const before = toData(v, w, h, 600, 200);
    const z = zoomAt(v, w, h, 2, 600, 200);
    expect(z.z).toBe(4);
    const [sx, sy] = toScreen(z, w, h, before[0], before[1]);
    expect(sx).toBeCloseTo(600, 6);
    expect(sy).toBeCloseTo(200, 6);
  });

  it("clamps zoom to its range", () => {
    expect(zoomAt(homeView(), w, h, 0.1, 10, 10).z).toBe(1);
    expect(zoomAt(homeView(), w, h, 1e6, 400, 300).z).toBe(MAX_ZOOM);
  });

  it("locks the centre at full view and keeps it inside the disk when zoomed", () => {
    expect(clampView({ x: 0.9, y: 0.1, z: 1 })).toEqual({
      x: 0.5,
      y: 0.5,
      z: 1,
    });
    const c = clampView({ x: 3, y: 3, z: 4 });
    expect(Math.hypot(c.x - 0.5, c.y - 0.5)).toBeCloseTo(0.55, 9);
    const p = panBy({ x: 0.5, y: 0.5, z: 8 }, w, h, -1e6, 0);
    expect(Math.hypot(p.x - 0.5, p.y - 0.5)).toBeLessThanOrEqual(0.55 + 1e-9);
  });

  it("pans by screen pixels", () => {
    const v = { x: 0.5, y: 0.5, z: 4 };
    const p = panBy(v, w, h, 50, -20);
    const [sx, sy] = toScreen(p, w, h, 0.5, 0.5);
    expect(sx).toBeCloseTo(w / 2 + 50, 6);
    expect(sy).toBeCloseTo(h / 2 - 20, 6);
  });
});

describe("fitView", () => {
  it("centres the points and zooms until they fill the margin", () => {
    const v = fitView(
      [
        [0.4, 0.45],
        [0.6, 0.55],
      ],
      800,
      800,
    );
    expect(v.x).toBeCloseTo(0.5);
    expect(v.y).toBeCloseTo(0.5);
    const k = baseScale(800, 800) * v.z;
    expect(0.2 * k).toBeCloseTo(0.7 * 800, 0);
  });

  it("is limited by the longer side on a wide map", () => {
    const v = fitView(
      [
        [0.45, 0.45],
        [0.55, 0.5],
      ],
      1200,
      400,
    );
    expect(0.1 * baseScale(1200, 400) * v.z).toBeLessThanOrEqual(0.7 * 1200);
    expect(0.05 * baseScale(1200, 400) * v.z).toBeLessThanOrEqual(
      0.7 * 400 + 1,
    );
  });

  it("never zooms out past home or in past the limit", () => {
    expect(
      fitView(
        [
          [0, 0],
          [1, 1],
        ],
        800,
        800,
      ).z,
    ).toBe(1);
    expect(
      fitView(
        [
          [0.5, 0.5],
          [0.5, 0.5],
        ],
        800,
        800,
      ).z,
    ).toBe(MAX_ZOOM);
  });
});

describe("focusZoom", () => {
  it("keeps the 5x zoom on large maps", () => {
    for (const n of [90_000, 449_000, 9_800, 1_500]) {
      expect(focusZoom(1, n)).toBe(5);
      expect(focusZoom(2, n)).toBe(5);
    }
  });

  it("never zooms out from where the view already is", () => {
    expect(focusZoom(12, 90_000)).toBe(12);
    expect(focusZoom(3, 12)).toBe(3);
  });

  it("stays wide enough on a small map to keep its neighbourhood in view", () => {
    expect(focusZoom(1, 178)).toBeCloseTo(Math.sqrt(178 / 60), 9);
    expect(focusZoom(1, 178)).toBeLessThan(2);
    expect(focusZoom(1, 12)).toBe(1);
  });
});
