export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const CELL = 64;

// Greedy rectangle packer: boxes are centred on (x, y) and may not overlap within `pad`.
export class Collider {
  private cols: number;
  private rows: number;
  private cells: Box[][];

  constructor(
    private width: number,
    private height: number,
    private pad = 4,
  ) {
    this.cols = Math.ceil(width / CELL) + 1;
    this.rows = Math.ceil(height / CELL) + 1;
    this.cells = Array.from({ length: this.cols * this.rows }, () => []);
  }

  private span(b: Box): [number, number, number, number] {
    const lim = (v: number, n: number) =>
      Math.max(0, Math.min(n - 1, Math.floor(v / CELL)));
    return [
      lim(b.x - b.w / 2 - this.pad, this.cols),
      lim(b.x + b.w / 2 + this.pad, this.cols),
      lim(b.y - b.h / 2 - this.pad, this.rows),
      lim(b.y + b.h / 2 + this.pad, this.rows),
    ];
  }

  private hits(a: Box, b: Box): boolean {
    return (
      Math.abs(a.x - b.x) < (a.w + b.w) / 2 + this.pad &&
      Math.abs(a.y - b.y) < (a.h + b.h) / 2 + this.pad
    );
  }

  inView(b: Box): boolean {
    return (
      b.x + b.w / 2 > 0 &&
      b.x - b.w / 2 < this.width &&
      b.y + b.h / 2 > 0 &&
      b.y - b.h / 2 < this.height
    );
  }

  fits(b: Box): boolean {
    const [x0, x1, y0, y1] = this.span(b);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (const o of this.cells[cy * this.cols + cx]!)
          if (this.hits(b, o)) return false;
      }
    }
    return true;
  }

  add(b: Box): void {
    const [x0, x1, y0, y1] = this.span(b);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++)
        this.cells[cy * this.cols + cx]!.push(b);
    }
  }

  place(b: Box): boolean {
    if (!this.inView(b) || !this.fits(b)) return false;
    this.add(b);
    return true;
  }
}

// How many word labels the view should carry: few when zoomed out, more as it magnifies.
// A small map may carry every word, since the collider already drops overlaps.
export function labelBudget(
  w: number,
  h: number,
  zoom: number,
  n = Infinity,
): number {
  const base = 22 + 28 * Math.log2(zoom);
  return Math.round(
    Math.min((w * h) / 14000, n <= SMALL_MAP ? Math.max(base, n) : base),
  );
}

const SMALL_MAP = 400;
