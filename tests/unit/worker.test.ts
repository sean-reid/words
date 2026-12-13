import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import worker, { type Env } from "../../worker/index";

const version = "2026-12-12.1";
const graph = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

let mf: Miniflare;
let env: Env;
const pending: Promise<unknown>[] = [];
const ctx = {
  waitUntil: (p: Promise<unknown>) => void pending.push(p),
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

const call = (path: string, init?: RequestInit) =>
  worker.fetch(new Request(`https://words.test${path}`, init), env, ctx);

beforeAll(async () => {
  mf = new Miniflare({
    workers: [
      {
        config: {
          name: "data",
          compatibilityDate: "2026-12-01",
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                type: "esm",
                contents:
                  "export default { fetch() { return new Response(null); } }",
              },
            },
          },
          env: { DATA: { type: "r2", name: "words" } },
        },
      },
    ],
  } as never);
  env = {
    DATA: (await mf.getR2Bucket("DATA")) as unknown as R2Bucket,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
  };
  Object.defineProperty(globalThis, "caches", {
    value: await mf.getCaches(),
    configurable: true,
  });
  await env.DATA.put(`${version}/webster-1913/graph.bin`, graph);
  await env.DATA.put(`${version}/webster-1913/meta.json`, '{"words":3}');
  await env.DATA.put(`${version}/webster-1913/tiles/3/5/2.bin`, graph);
  await env.DATA.put(`${version}/webster-1913/notes.json`, "plain", {
    httpMetadata: { contentType: "text/plain" },
  });
  await env.DATA.put("latest.json", `{"version":"${version}"}`);
});

afterAll(async () => {
  await Promise.allSettled(pending);
  await mf.dispose();
});

describe("worker", () => {
  it("answers health", async () => {
    const res = await call("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("404s unknown api paths", async () => {
    expect((await call("/api/nope")).status).toBe(404);
  });

  it("hands everything else to assets", async () => {
    expect(await (await call("/webster-1913")).text()).toBe("asset");
  });
});

const IMMUTABLE = "public, max-age=31536000, immutable";
const bytes = async (res: Response) => new Uint8Array(await res.arrayBuffer());
const settle = () => Promise.all(pending.splice(0));

describe("/data", () => {
  const path = `/data/${version}/webster-1913/graph.bin`;

  it("serves a hit with immutable headers", async () => {
    const res = await call(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("etag")).toBeTruthy();
    expect(await bytes(res)).toEqual(graph);
  });

  it("infers json from the extension", async () => {
    const res = await call(`/data/${version}/webster-1913/meta.json`);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ words: 3 });
  });

  it("prefers stored content-type over the extension", async () => {
    const res = await call(`/data/${version}/webster-1913/notes.json`);
    expect(res.headers.get("content-type")).toBe("text/plain");
  });

  it("serves tile keys", async () => {
    const res = await call(`/data/${version}/webster-1913/tiles/3/5/2.bin`);
    expect(res.status).toBe(200);
    expect(await bytes(res)).toEqual(graph);
  });

  it("404s a miss with a short cache", async () => {
    const res = await call(`/data/${version}/webster-1913/nope.bin`);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(await res.json()).toEqual({ error: "not found" });
  });

  it("404s a miss on HEAD", async () => {
    const res = await call(`/data/${version}/webster-1913/nope.bin`, {
      method: "HEAD",
    });
    expect(res.status).toBe(404);
  });

  it.each([
    `/data/${version}/..%2Flatest.json`,
    `/data/${version}%2F%2e%2e%2Flatest.json`,
    `/data/${version}//webster-1913/graph.bin`,
    `/data/${version}/webster-1913/%5Cgraph.bin`,
    `/data/${version}/webster-1913/.hidden`,
    `/data/.hidden/webster-1913/graph.bin`,
    `/data/other.json`,
    `/data/x/y`,
    `/data/${version}/graph.bin`,
    `/data/latest.json/extra`,
    `/data/2026-12-12/webster-1913/graph.bin`,
    `/data/`,
    `/data/${version}/webster-1913/`,
  ])("rejects %s", async (p) => {
    expect((await call(p)).status).toBe(404);
  });

  it("answers If-None-Match with 304 and keeps etag and cache-control", async () => {
    const etag = (await call(path)).headers.get("etag")!;
    const res = await call(path, { headers: { "if-none-match": etag } });
    expect(res.status).toBe(304);
    expect(res.headers.get("etag")).toBe(etag);
    expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
  });

  it("answers If-Modified-Since with 304", async () => {
    const res = await call(path, {
      headers: {
        "if-modified-since": new Date(Date.now() + 60_000).toUTCString(),
      },
    });
    expect(res.status).toBe(304);
  });

  it("answers an If-Match mismatch with 412 and no cache headers", async () => {
    const res = await call(path, { headers: { "if-match": '"nope"' } });
    expect(res.status).toBe(412);
    expect(res.headers.get("cache-control")).toBeNull();
    expect(res.headers.get("content-type")).toBeNull();
  });

  it("answers a failed If-Unmodified-Since with 412", async () => {
    const res = await call(path, {
      headers: { "if-unmodified-since": new Date(0).toUTCString() },
    });
    expect(res.status).toBe(412);
  });

  it("serves a matching If-Match", async () => {
    const etag = (await call(path)).headers.get("etag")!;
    const res = await call(path, { headers: { "if-match": etag } });
    expect(res.status).toBe(200);
  });

  it("answers Range with 206", async () => {
    const res = await call(path, { headers: { range: "bytes=2-5" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(res.headers.get("content-length")).toBe("4");
    expect(await bytes(res)).toEqual(graph.slice(2, 6));
  });

  it("answers a suffix Range", async () => {
    const res = await call(path, { headers: { range: "bytes=-3" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 7-9/10");
  });

  it.each(["bytes=100-200", "bytes=10-", "bytes=-0"])(
    "answers unsatisfiable %s with 416",
    async (range) => {
      const res = await call(path, { headers: { range } });
      expect(res.status).toBe(416);
      expect(res.headers.get("content-range")).toBe("bytes */10");
    },
  );

  it("404s a Range on a missing key", async () => {
    const res = await call(`/data/${version}/webster-1913/nope.bin`, {
      headers: { range: "bytes=0-1" },
    });
    expect(res.status).toBe(404);
  });

  it("answers HEAD without a body", async () => {
    const res = await call(path, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("10");
    expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
    expect(await res.text()).toBe("");
  });

  it.each(["POST", "PUT", "DELETE"])(
    "405s %s with an Allow header",
    async (method) => {
      const res = await call(path, {
        method,
        body: method === "DELETE" ? undefined : "x",
      });
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, HEAD");
    },
  );

  it("serves latest.json with a short cache", async () => {
    const res = await call("/data/latest.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(await res.json()).toEqual({ version });
  });
});

describe("/data through the cache", () => {
  const key = `${version}/webster-1913/warm.bin`;
  const path = `/data/${key}`;
  const latest = "/data/latest.json";
  let etag: string;

  beforeAll(async () => {
    await env.DATA.put(key, graph);
    const cold = await call(path);
    etag = cold.headers.get("etag")!;
    await cold.arrayBuffer();
    await (await call(latest)).arrayBuffer();
    await settle();
  });

  it("serves a warm GET from the cache after the object is gone", async () => {
    const stored = await env.DATA.get("latest.json");
    await env.DATA.delete("latest.json");
    await env.DATA.delete(key);
    try {
      const res = await call(path);
      expect(res.status).toBe(200);
      expect(res.headers.get("etag")).toBe(etag);
      expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
      expect(res.headers.get("content-type")).toBe("application/octet-stream");
      expect(await bytes(res)).toEqual(graph);

      const pointer = await call(latest);
      expect(pointer.status).toBe(200);
      expect(pointer.headers.get("cache-control")).toBe("public, max-age=60");
      expect(await pointer.json()).toEqual({ version });
    } finally {
      await env.DATA.put(key, graph);
      await env.DATA.put("latest.json", await stored!.text());
    }
  });

  it("answers HEAD with no body after a warm GET", async () => {
    const res = await call(path, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("still answers Range with 206 after a warm GET", async () => {
    const res = await call(path, { headers: { range: "bytes=0-1" } });
    expect(res.status).toBe(206);
    expect(await bytes(res)).toEqual(graph.slice(0, 2));
  });

  it("still answers If-None-Match with 304 after a warm GET", async () => {
    const res = await call(path, { headers: { "if-none-match": etag } });
    expect(res.status).toBe(304);
  });
});
