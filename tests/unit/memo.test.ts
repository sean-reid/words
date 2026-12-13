import { describe, expect, it, vi } from "vitest";
import { memo } from "../../src/graph/memo";
import { neighbours } from "../../src/graph/neighbours";
import { encodeGraph } from "./encode-graph";

describe("memo", () => {
  it("computes once per key however often it is read", () => {
    const compute = vi.fn((k: number) => [k]);
    const get = memo(3, compute);
    for (let i = 0; i < 5; i++) {
      get(1);
      get(2);
    }
    expect(compute).toHaveBeenCalledTimes(2);
    expect(get(1)).toBe(get(1));
  });

  it("drops the least recently used key past its size", () => {
    const compute = vi.fn((k: number) => k);
    const get = memo(2, compute);
    get(1);
    get(2);
    get(1);
    get(3);
    expect(compute).toHaveBeenCalledTimes(3);
    get(1);
    expect(compute).toHaveBeenCalledTimes(3);
    get(2);
    expect(compute).toHaveBeenCalledTimes(4);
  });

  it("holds values that are falsy but defined", () => {
    const compute = vi.fn(() => 0);
    const get = memo(2, compute);
    get("a");
    get("a");
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("sorts a word's neighbours once across repeated paints", () => {
    const g = encodeGraph(4, [
      [0, 1],
      [2, 0],
      [0, 3],
      [3, 0],
    ]);
    const pagerank = Float32Array.from([0.1, 0.2, 0.4, 0.3]);
    const compute = vi.fn((id: number) => neighbours(g, { pagerank }, id));
    const get = memo(6, compute);
    const first = get(0);
    for (let toggle = 0; toggle < 4; toggle++) get(0);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ defined: [2, 3], helps: [3, 1], mutual: [3] });
    get(1);
    get(0);
    expect(compute).toHaveBeenCalledTimes(2);
  });
});
