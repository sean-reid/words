import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoader, type Progress } from "../../src/app/data";
import { type Bucket, laidOut, laidOutBlobs, serve } from "./bucket";

const out = process.env.WORDGRAPH_OUT;

describe.skipIf(!out).each([
  ["blob", laidOutBlobs],
  ["legacy", laidOut],
] as const)(
  "the loader against the wordgraph fixture, %s layout",
  (_n, lay) => {
    let bucket: Bucket;
    beforeAll(async () => {
      bucket = await serve(lay(out!));
    });
    afterAll(() => bucket.close());

    it("decodes a dataset, reports progress up to the listed sizes, and caches", async () => {
      const loader = createLoader(bucket.base);
      const seen: Progress[] = [];
      const data = await loader.dataset("webster-1913", (p) => seen.push(p));
      const meta = JSON.parse(readFileSync(join(out!, "meta.json"), "utf8"));
      const total = meta.files
        .filter(
          (f: { file: string }) =>
            f.file.endsWith(".bin") && !f.file.startsWith("defs/"),
        )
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

    it("serves the thumbnail the index points at", async () => {
      const loader = createLoader(bucket.base);
      const index = await loader.index();
      const res = await fetch(loader.thumbUrl(index, index.dictionaries[0]!));
      expect(res.ok).toBe(true);
      expect(await res.text()).toMatch(/^<svg /);
    });

    it("does not cache a failed binary and loads it on retry", async () => {
      const loader = createLoader(bucket.base);
      await loader.index();
      bucket.down.value = true;
      bucket.down.match = /\.bin$|\/blobs\//;
      await expect(loader.dataset("webster-1913")).rejects.toThrow(/503/);
      bucket.down.value = false;
      bucket.down.match = null;
      const data = await loader.dataset("webster-1913");
      expect(data.graph.m).toBe(data.meta.edges);
      expect(await loader.dataset("webster-1913")).toBe(data);
    });

    it("reports progress from the listed sizes when the response has no Content-Length", async () => {
      bucket.chunked.value = true;
      try {
        const seen: Progress[] = [];
        const data = await createLoader(bucket.base).dataset(
          "webster-1913",
          (p) => seen.push(p),
        );
        expect(data.words.n).toBe(data.meta.nodes);
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.at(-1)?.loaded).toBe(seen.at(-1)?.total);
      } finally {
        bucket.chunked.value = false;
      }
    });

    it("reaches exactly 100% of the listed sizes when the binaries arrive gzip-encoded", async () => {
      bucket.gzip.value = true;
      try {
        const seen: Progress[] = [];
        const data = await createLoader(bucket.base).dataset(
          "webster-1913",
          (p) => seen.push(p),
        );
        expect(data.graph.m).toBe(data.meta.edges);
        expect(seen.at(-1)?.loaded).toBe(seen.at(-1)?.total);
        expect(Math.max(...seen.map((p) => p.loaded))).toBe(seen[0]?.total);
      } finally {
        bucket.gzip.value = false;
      }
    });

    it("rejects an unknown dictionary and retries after an outage", async () => {
      const loader = createLoader(bucket.base);
      bucket.down.value = true;
      await expect(loader.dataset("webster-1913")).rejects.toThrow(/503/);
      bucket.down.value = false;
      expect((await loader.dataset("webster-1913")).words.n).toBeGreaterThan(0);
      await expect(loader.dataset("nope")).rejects.toThrow(/unknown/);
    });
  },
);
