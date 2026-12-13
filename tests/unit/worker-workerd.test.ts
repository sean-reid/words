import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Workerd, startWorkerd } from "./workerd";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const raw = Buffer.from(
  Array.from({ length: 20000 }, (_, i) => (i * 7 + (i >> 5)) & 0xff),
);
const packed = gzipSync(raw, { level: 9 });
const key = "2026-12-12.1/webster-1913/graph.bin";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

let w: Workerd;

beforeAll(async () => {
  w = await startWorkerd();
  await w.bucket.put(key, new Uint8Array(packed), {
    httpMetadata: {
      contentType: "application/octet-stream",
      contentEncoding: "gzip",
    },
  });
  await w.bucket.put("2026-12-12.1/webster-1913/meta.json", '{"a":1}');
}, 30_000);

afterAll(async () => {
  await w.dispose();
});

describe("/data in workerd", () => {
  it("serves a gzip client the stored bytes, cold and from the cache", async () => {
    for (let i = 0; i < 6; i++) {
      const res = await w.get(`/data/${key}`, "gzip");
      expect(res.status).toBe(200);
      expect(res.headers["content-encoding"]).toBe("gzip");
      expect(sha(gunzipSync(res.body))).toBe(sha(raw));
      await pause(100);
    }
  });

  it("serves a client with no Accept-Encoding the decoded bytes, cold and from the cache", async () => {
    for (let i = 0; i < 6; i++) {
      const res = await w.get(`/data/${key}`);
      expect(res.status).toBe(200);
      expect(res.headers["content-encoding"]).toBeUndefined();
      expect(sha(res.body)).toBe(sha(raw));
      await pause(100);
    }
  });

  it("leaves a plain json response for the edge to compress", async () => {
    for (let i = 0; i < 3; i++) {
      const res = await w.get(
        "/data/2026-12-12.1/webster-1913/meta.json",
        "gzip",
      );
      expect(res.headers["content-encoding"]).toBeUndefined();
      await pause(100);
    }
  });
});
