import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { gzipSync } from "node:zlib";
import { Miniflare } from "miniflare";
import worker, { type Env } from "../../worker/index";

const version = "2026-12-12.1";
const blob = "ab".repeat(32);
const graph = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const packed = new Uint8Array(gzipSync(Buffer.alloc(4096, 7), { level: 9 }));
const unpacked = new Uint8Array(4096).fill(7);

let mf: Miniflare;
let originalCaches: PropertyDescriptor | undefined;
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
  originalCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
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
  await env.DATA.put(`${version}/webster-1913/packed.bin`, packed, {
    httpMetadata: {
      contentType: "application/octet-stream",
      contentEncoding: "gzip",
    },
  });
  await env.DATA.put(`blobs/${blob}`, graph);
  await env.DATA.put(`blobs/${"cd".repeat(32)}`, packed, {
    httpMetadata: {
      contentType: "application/octet-stream",
      contentEncoding: "gzip",
    },
  });
  await env.DATA.put("latest.json", `{"version":"${version}"}`);
});

afterAll(async () => {
  await Promise.allSettled(pending);
  await mf.dispose();
  if (originalCaches)
    Object.defineProperty(globalThis, "caches", originalCaches);
  else Reflect.deleteProperty(globalThis, "caches");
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

  it("serves a blob by hash with immutable caching", async () => {
    const res = await call(`/data/blobs/${blob}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(graph);
  });

  it("serves a gzip-stored blob decoded for a client that does not accept gzip", async () => {
    const res = await call(`/data/blobs/${"cd".repeat(32)}`, {
      headers: { "accept-encoding": "identity" },
    });
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(unpacked);
  });

  it("404s a blob that is not stored", async () => {
    expect((await call(`/data/blobs/${"ef".repeat(32)}`)).status).toBe(404);
  });

  it.each([
    "/data/blobs/",
    "/data/blobs/abc",
    `/data/blobs/${blob.toUpperCase()}`,
    `/data/blobs/${blob}0`,
    `/data/blobs/${blob}/extra`,
    `/data/blobs/%2e%2e%2flatest.json`,
    `/data/blobs/..%2F${blob}`,
    `/data/blobs//${blob}`,
  ])("rejects the blob path %s", async (p) => {
    expect((await call(p)).status).toBe(404);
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

  it.each(["bytes=0-", "bytes=0-100", "bytes=-100"])(
    "answers whole-object %s with 206",
    async (range) => {
      const res = await call(path, { headers: { range } });
      expect(res.status).toBe(206);
      expect(res.headers.get("content-range")).toBe("bytes 0-9/10");
      expect(await bytes(res)).toEqual(graph);
    },
  );

  it.each(["bytes=5-2", "items=0-1", "bytes=0-1,3-4", "bytes=-"])(
    "ignores malformed %s and serves 200",
    async (range) => {
      const res = await call(path, { headers: { range } });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-range")).toBeNull();
      expect(await bytes(res)).toEqual(graph);
    },
  );

  it("answers If-Unmodified-Since equal to Last-Modified with 200", async () => {
    const lastModified = (await call(path)).headers.get("last-modified")!;
    const res = await call(path, {
      headers: { "if-unmodified-since": lastModified },
    });
    expect(res.status).toBe(200);
  });

  it("answers If-Modified-Since equal to Last-Modified with 304", async () => {
    const lastModified = (await call(path)).headers.get("last-modified")!;
    const res = await call(path, {
      headers: { "if-modified-since": lastModified },
    });
    expect(res.status).toBe(304);
  });

  it("answers If-None-Match with a passing If-Unmodified-Since as 304", async () => {
    const first = await call(path);
    const res = await call(path, {
      headers: {
        "if-none-match": first.headers.get("etag")!,
        "if-unmodified-since": first.headers.get("last-modified")!,
      },
    });
    expect(res.status).toBe(304);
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

  it("keys the cache on the decoded key and ignores the query", async () => {
    const spaced = `${version}/d/a b.bin`;
    await env.DATA.put(spaced, graph);
    await (await call(`/data/${version}/d/a%20b.bin`)).arrayBuffer();
    await settle();
    await env.DATA.delete(spaced);
    const res = await call(`/data/${version}/d/a b.bin?x=1`);
    expect(res.status).toBe(200);
    expect(await bytes(res)).toEqual(graph);
  });

  it("never touches the cache for a rejected path", async () => {
    const match = vi.spyOn(caches.default, "match");
    const put = vi.spyOn(caches.default, "put");
    try {
      const res = await call(`/data/${version}%2F%2e%2e%2Flatest.json`);
      expect(res.status).toBe(404);
      await settle();
      expect(match).not.toHaveBeenCalled();
      expect(put).not.toHaveBeenCalled();
    } finally {
      match.mockRestore();
      put.mockRestore();
    }
  });
});

describe("/data with a stored gzip object", () => {
  const path = `/data/${version}/webster-1913/packed.bin`;
  const gz = { "accept-encoding": "gzip, br" };

  it("serves the stored bytes with content-encoding to a gzip client", async () => {
    const res = await call(path, { headers: gz });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    expect(res.headers.get("content-length")).toBe(String(packed.length));
    expect(res.headers.get("accept-ranges")).toBeNull();
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(await bytes(res)).toEqual(packed);
  });

  it.each([undefined, "identity", "br", "gzip;q=0", "*;q=0"])(
    "decodes in the worker for accept-encoding %s",
    async (value) => {
      const res = await call(path, {
        headers: value ? { "accept-encoding": value } : {},
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-encoding")).toBeNull();
      expect(res.headers.get("content-length")).toBeNull();
      expect(res.headers.get("vary")).toBe("Accept-Encoding");
      expect(await bytes(res)).toEqual(unpacked);
    },
  );

  it.each(["gzip", "GZIP", "x-gzip", "*", "br, gzip;q=0.5", "*;q=0.1"])(
    "serves encoded for accept-encoding %s",
    async (value) => {
      const res = await call(path, { headers: { "accept-encoding": value } });
      expect(res.headers.get("content-encoding")).toBe("gzip");
    },
  );

  it("gives the two representations different etags", async () => {
    const enc = (await call(path, { headers: gz })).headers.get("etag")!;
    const dec = (await call(path)).headers.get("etag")!;
    expect(enc).not.toBe(dec);
  });

  it("answers If-None-Match per representation", async () => {
    const enc = (await call(path, { headers: gz })).headers.get("etag")!;
    const dec = (await call(path)).headers.get("etag")!;
    const hit = await call(path, {
      headers: { ...gz, "if-none-match": enc },
    });
    expect(hit.status).toBe(304);
    expect(hit.headers.get("etag")).toBe(enc);
    expect(hit.headers.get("vary")).toBe("Accept-Encoding");
    const cross = await call(path, {
      headers: { ...gz, "if-none-match": dec },
    });
    expect(cross.status).toBe(200);
    const same = await call(path, { headers: { "if-none-match": dec } });
    expect(same.status).toBe(304);
  });

  it("answers If-Match and If-Unmodified-Since with 412 when they fail", async () => {
    const a = await call(path, { headers: { ...gz, "if-match": '"nope"' } });
    expect(a.status).toBe(412);
    const b = await call(path, {
      headers: { ...gz, "if-unmodified-since": new Date(0).toUTCString() },
    });
    expect(b.status).toBe(412);
  });

  it("serves a matching If-Match", async () => {
    const etag = (await call(path, { headers: gz })).headers.get("etag")!;
    const res = await call(path, { headers: { ...gz, "if-match": etag } });
    expect(res.status).toBe(200);
  });

  it("answers If-Modified-Since with 304", async () => {
    const res = await call(path, {
      headers: {
        ...gz,
        "if-modified-since": new Date(Date.now() + 60_000).toUTCString(),
      },
    });
    expect(res.status).toBe(304);
  });

  it.each([
    ["bytes=2-5", gz],
    ["bytes=-3", gz],
    ["bytes=9999-", gz],
    ["bytes=2-5", {}],
    ["bytes=9999-", {}],
  ])(
    "ignores Range %s and answers 200 with the whole object",
    async (range, extra) => {
      const res = await call(path, { headers: { range, ...extra } });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-range")).toBeNull();
      const want = "accept-encoding" in extra ? packed : unpacked;
      expect(await bytes(res)).toEqual(want);
    },
  );

  it("answers HEAD with encoded length and no body", async () => {
    const res = await call(path, { method: "HEAD", headers: gz });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(res.headers.get("content-length")).toBe(String(packed.length));
    expect(await res.text()).toBe("");
  });

  it("answers HEAD for an identity client without a length", async () => {
    const res = await call(path, { method: "HEAD" });
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("content-length")).toBeNull();
  });

  it("leaves identity objects without content-encoding or vary", async () => {
    const res = await call(`/data/${version}/webster-1913/graph.bin`, {
      headers: gz,
    });
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("vary")).toBeNull();
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(await bytes(res)).toEqual(graph);
  });

  it("serves an identity object byte-ranged to a gzip client", async () => {
    const res = await call(`/data/${version}/webster-1913/graph.bin`, {
      headers: { ...gz, range: "bytes=2-5" },
    });
    expect(res.status).toBe(206);
    expect(await bytes(res)).toEqual(graph.slice(2, 6));
  });
});

describe("/data accept-encoding parsing", () => {
  const path = `/data/${version}/webster-1913/packed.bin`;
  const encoded = async (value: string) =>
    (await call(path, { headers: { "accept-encoding": value } })).headers.get(
      "content-encoding",
    ) === "gzip";

  it.each([
    "gzip ;q=1",
    "gzip ; q=0.5",
    "br, gzip ; q = 0.5",
    "*, gzip;q=1",
    "gzip;q=0, gzip;q=1",
    "gzip;q=0, *;q=1, gzip;q=1",
    "x-gzip",
    " GZip ",
    "identity, *",
  ])("serves encoded for %s", async (value) => {
    expect(await encoded(value)).toBe(true);
  });

  it.each([
    "gzip;q=0, *",
    "*, gzip;q=0",
    "gzip ; q = 0",
    "x-gzip;q=0, *",
    "gzip;q=abc",
    "*;q=0, br",
    "identity",
  ])("decodes for %s", async (value) => {
    expect(await encoded(value)).toBe(false);
  });

  it("answers 500 for an unsupported stored encoding", async () => {
    const key = `${version}/webster-1913/brotli.bin`;
    await env.DATA.put(key, graph, { httpMetadata: { contentEncoding: "br" } });
    const res = await call(`/data/${key}`, {
      headers: { "accept-encoding": "gzip, br" },
    });
    expect(res.status).toBe(500);
    await res.arrayBuffer();
  });
});

describe("/data cache with a stored gzip object", () => {
  const key = `${version}/webster-1913/cached-packed.bin`;
  const path = `/data/${key}`;
  const gz = { "accept-encoding": "gzip" };

  beforeAll(async () => {
    await env.DATA.put(key, packed, {
      httpMetadata: { contentEncoding: "gzip" },
    });
  });

  it("keeps the two representations apart in either warm order", async () => {
    await (await call(path)).arrayBuffer();
    await (await call(path, { headers: gz })).arrayBuffer();
    await settle();
    await env.DATA.delete(key);
    try {
      const enc = await call(path, { headers: gz });
      expect(enc.headers.get("content-encoding")).toBe("gzip");
      expect(enc.headers.get("vary")).toBe("Accept-Encoding");
      expect(enc.headers.get("etag")).not.toMatch(/-id"$/);
      await enc.arrayBuffer();
      const dec = await call(path);
      expect(dec.headers.get("content-encoding")).toBeNull();
      expect(await bytes(dec)).toEqual(unpacked);
    } finally {
      await env.DATA.put(key, packed, {
        httpMetadata: { contentEncoding: "gzip" },
      });
    }
  });

  it("serves a cached encoded hit a 304 on a matching etag", async () => {
    const etag = (await call(path, { headers: gz })).headers.get("etag")!;
    const res = await call(path, {
      headers: { ...gz, "if-none-match": etag },
    });
    expect(res.status).toBe(304);
  });
});

describe("/data when the cache drops content-encoding on put", () => {
  const key = `${version}/webster-1913/stripped.bin`;
  const path = `/data/${key}`;
  const gz = { "accept-encoding": "gzip" };
  const type = "application/vnd.example";
  const entries = new Map<string, { body: Uint8Array; headers: Headers }>();
  let real: PropertyDescriptor | undefined;

  const fake = {
    async match(req: Request) {
      const hit = entries.get(req.url);
      return hit
        ? new Response(hit.body, { status: 200, headers: hit.headers })
        : undefined;
    },
    async put(req: Request, res: Response) {
      const headers = new Headers(res.headers);
      headers.delete("content-encoding");
      entries.set(req.url, { body: await bytes(res), headers });
    },
  };
  const keyed = (suffix: string) =>
    [...entries.keys()].find((k) => k.endsWith(suffix))!;
  const warm = async (headers: Record<string, string>) => {
    await (await call(path, { headers })).arrayBuffer();
    await settle();
  };
  const put = () =>
    env.DATA.put(key, packed, {
      httpMetadata: { contentType: type, contentEncoding: "gzip" },
    });

  beforeAll(async () => {
    real = Object.getOwnPropertyDescriptor(globalThis, "caches");
    Object.defineProperty(globalThis, "caches", {
      value: { default: fake },
      configurable: true,
    });
    await put();
  });

  afterAll(() => {
    Object.defineProperty(globalThis, "caches", real!);
  });

  beforeEach(() => entries.clear());

  it("serves a cache hit gzipped to a gzip client", async () => {
    await warm(gz);
    expect(entries.size).toBe(1);
    const stored = [...entries.values()][0]!;
    expect(stored.headers.get("content-encoding")).toBeNull();
    expect(stored.headers.get("content-type")).toBe("application/octet-stream");
    expect(stored.headers.get("cache-control")).toBe(
      `${IMMUTABLE}, no-transform`,
    );
    expect(stored.body).toEqual(packed);

    await env.DATA.delete(key);
    try {
      const res = await call(path, { headers: gz });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-encoding")).toBe("gzip");
      expect(res.headers.get("content-length")).toBe(String(packed.length));
      expect(res.headers.get("x-words-encoding")).toBeNull();
      expect(res.headers.get("x-words-type")).toBeNull();
      expect(res.headers.get("vary")).toBe("Accept-Encoding");
      expect(res.headers.get("content-type")).toBe(type);
      expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
      expect(await bytes(res)).toEqual(packed);
    } finally {
      await put();
    }
  });

  it("never gives the marked entry to a client that does not accept gzip", async () => {
    await warm(gz);
    const res = await call(path);
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("x-words-encoding")).toBeNull();
    expect(res.headers.get("content-type")).toBe(type);
    expect(await bytes(res)).toEqual(unpacked);
    await settle();
    const second = await call(path);
    expect(second.headers.get("content-encoding")).toBeNull();
    expect(await bytes(second)).toEqual(unpacked);
  });

  it("refuses a marked entry found under the identity key", async () => {
    await warm(gz);
    await warm({});
    entries.set(keyed("ae=identity2"), entries.get(keyed("ae=gzip2"))!);
    const res = await call(path);
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(await bytes(res)).toEqual(unpacked);
  });

  it.each(["ae=gzip", "ae=identity"])(
    "never reads an unmarked entry under the old key %s",
    async (suffix) => {
      await warm(gz);
      const origin = new URL(keyed("ae=gzip2")).origin;
      entries.set(
        `${origin}/data/${key.split("/").map(encodeURIComponent).join("/")}?${suffix}`,
        {
          body: new Uint8Array([9, 9, 9]),
          headers: new Headers({ "content-type": "text/plain" }),
        },
      );
      const res = await call(path, {
        headers: suffix === "ae=gzip" ? gz : {},
      });
      expect(await bytes(res)).toEqual(
        suffix === "ae=gzip" ? packed : unpacked,
      );
    },
  );

  it.each(["meta.json", "thumb.svg"])(
    "caches %s unmarked and unchanged",
    async (name) => {
      const other = `${version}/webster-1913/${name}`;
      await env.DATA.put(other, "{}");
      await (await call(`/data/${other}`, { headers: gz })).arrayBuffer();
      await settle();
      const stored = [...entries.values()][0]!;
      expect(stored.headers.get("x-words-encoding")).toBeNull();
      expect(stored.headers.get("x-words-type")).toBeNull();
      expect(stored.headers.get("cache-control")).toBe(IMMUTABLE);
      const res = await call(`/data/${other}`, { headers: gz });
      expect(res.headers.get("x-words-encoding")).toBeNull();
      expect(res.headers.get("content-encoding")).toBeNull();
      expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
      await res.arrayBuffer();
    },
  );
});
