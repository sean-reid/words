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

describe("/data", () => {
  const path = `/data/${version}/webster-1913/graph.bin`;

  it("serves a hit with immutable headers", async () => {
    const res = await call(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("etag")).toBeTruthy();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(graph);
  });

  it("infers json from the extension", async () => {
    const res = await call(`/data/${version}/webster-1913/meta.json`);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ words: 3 });
  });

  it("fills the cache and serves from it", async () => {
    await (await call(path)).arrayBuffer();
    await Promise.all(pending);
    const cached = await caches.default.match(
      new Request(`https://words.test${path}`),
    );
    expect(cached?.status).toBe(200);
    const again = await call(path);
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(graph);
  });

  it("404s a miss with a short cache", async () => {
    const res = await call(`/data/${version}/webster-1913/nope.bin`);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(await res.json()).toEqual({ error: "not found" });
  });

  it.each([
    `/data/${version}/..%2Flatest.json`,
    `/data/${version}%2F%2e%2e%2Flatest.json`,
    `/data/${version}//webster-1913/graph.bin`,
    `/data/${version}/webster-1913/%5Cgraph.bin`,
    `/data/.hidden/graph.bin`,
    `/data/`,
    `/data/${version}/webster-1913/`,
  ])("rejects %s", async (p) => {
    const res = await call(p);
    expect(res.status).toBe(404);
  });

  it("answers If-None-Match with 304", async () => {
    const etag = (await call(path)).headers.get("etag")!;
    const res = await call(path, { headers: { "if-none-match": etag } });
    expect(res.status).toBe(304);
    expect(res.headers.get("etag")).toBe(etag);
  });

  it("answers Range with 206", async () => {
    const res = await call(path, { headers: { range: "bytes=2-5" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(graph.slice(2, 6));
  });

  it("answers a suffix Range", async () => {
    const res = await call(path, { headers: { range: "bytes=-3" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 7-9/10");
  });

  it("answers HEAD without a body", async () => {
    const res = await call(path, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("10");
    expect(await res.text()).toBe("");
  });

  it("405s POST with an Allow header", async () => {
    const res = await call(path, { method: "POST", body: "x" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
  });

  it("serves latest.json with a short cache", async () => {
    const res = await call("/data/latest.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(await res.json()).toEqual({ version });
  });
});
