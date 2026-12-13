import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoader, type Progress } from "../../src/app/data";
import { type Bucket, VERSION, laidOut, serve } from "./bucket";

const out = process.env.WORDGRAPH_OUT;

describe.skipIf(!out)("the loader against the wordgraph fixture", () => {
  let bucket: Bucket;
  beforeAll(async () => {
    bucket = await serve(laidOut(out!));
  });
  afterAll(() => bucket.close());

  it("decodes a dataset, reports progress up to the listed sizes, and caches", async () => {
    const loader = createLoader(bucket.base);
    const seen: Progress[] = [];
    const data = await loader.dataset("webster-1913", (p) => seen.push(p));
    const meta = JSON.parse(readFileSync(join(out!, "meta.json"), "utf8"));
    const total = meta.files
      .filter((f: { file: string }) => f.file.endsWith(".bin"))
      .reduce((s: number, f: { bytes: number }) => s + f.bytes, 0);
    expect(data.words.n).toBe(meta.nodes);
    expect(data.graph.m).toBe(meta.edges);
    expect(data.metrics.n).toBe(meta.nodes);
    expect(data.layout.n).toBe(meta.nodes);
    expect(data.dict.id).toBe("webster-1913");
    expect(seen.length).toBeGreaterThan(4);
    expect(seen.every((p) => p.total === total)).toBe(true);
    expect(seen.map((p) => p.loaded)).toEqual(
      [...seen.map((p) => p.loaded)].sort((a, b) => a - b),
    );
    expect(seen.at(-1)?.loaded).toBe(total);

    const before = bucket.hits.length;
    expect(await loader.dataset("webster-1913")).toBe(data);
    expect(await loader.meta("webster-1913")).toBe(data.meta);
    expect(bucket.hits.length).toBe(before);
  });

  it("fetches latest.json once however many loads ask", async () => {
    const loader = createLoader(bucket.base);
    const start = bucket.hits.length;
    await Promise.all([
      loader.index(),
      loader.meta("webster-1913"),
      loader.index(),
    ]);
    const latest = bucket.hits
      .slice(start)
      .filter((h) => h.endsWith("latest.json"));
    expect(latest).toHaveLength(1);
  });

  it("serves the thumbnail path listed for the version", async () => {
    const loader = createLoader(bucket.base);
    const res = await fetch(loader.thumbUrl(VERSION, "webster-1913"));
    expect(res.ok).toBe(true);
    expect(await res.text()).toMatch(/^<svg /);
  });

  it("rejects an unknown dictionary and retries after an outage", async () => {
    const loader = createLoader(bucket.base);
    bucket.down.value = true;
    await expect(loader.dataset("webster-1913")).rejects.toThrow(/503/);
    bucket.down.value = false;
    expect((await loader.dataset("webster-1913")).words.n).toBeGreaterThan(0);
    await expect(loader.dataset("nope")).rejects.toThrow(/unknown/);
  });
});
