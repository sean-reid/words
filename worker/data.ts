export interface DataEnv {
  DATA: R2Bucket;
}

const IMMUTABLE = "public, max-age=31536000, immutable";
const POINTER = "public, max-age=60";
const TYPES: Record<string, string> = {
  json: "application/json",
  bin: "application/octet-stream",
  svg: "image/svg+xml",
};

const notFound = () =>
  Response.json(
    { error: "not found" },
    { status: 404, headers: { "cache-control": "public, max-age=60" } },
  );

const VERSION = /^\d{4}-\d{2}-\d{2}\.\d+$/;

export function dataKey(pathname: string): string | null {
  let rest: string;
  try {
    rest = decodeURIComponent(pathname.slice("/data/".length));
  } catch {
    return null;
  }
  if (rest.includes("\\")) return null;
  if (rest === "latest.json") return rest;
  const segments = rest.split("/");
  if (segments.some((s) => s === "" || s.startsWith("."))) return null;
  if (segments.length < 3 || !VERSION.test(segments[0] ?? "")) return null;
  return rest;
}

const cacheControl = (key: string) =>
  key === "latest.json" ? POINTER : IMMUTABLE;

function contentType(obj: R2Object, key: string): string {
  const stored = obj.httpMetadata?.contentType;
  if (stored) return stored;
  const ext = key.slice(key.lastIndexOf(".") + 1);
  return TYPES[ext] ?? "application/octet-stream";
}

type ByteRange = { offset: number; length: number };

function parseRange(
  header: string,
  size: number,
): ByteRange | "ignore" | "unsatisfiable" {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "ignore";
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0 || size === 0) return "unsatisfiable";
    return { offset: Math.max(size - n, 0), length: Math.min(n, size) };
  }
  const start = Number(m[1]);
  if (m[2] !== "" && Number(m[2]) < start) return "ignore";
  if (start >= size) return "unsatisfiable";
  const end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  return { offset: start, length: end - start + 1 };
}

const rangeNotSatisfiable = (size: number) =>
  new Response(null, {
    status: 416,
    headers: { "content-range": `bytes */${size}` },
  });

const STORED = "gzip";

function acceptsGzip(header: string | null): boolean {
  let gzip: number | undefined;
  let star: number | undefined;
  for (const part of (header ?? "").split(",")) {
    const [rawName, ...params] = part.toLowerCase().split(";");
    const name = rawName?.trim();
    const isGzip = name === STORED || name === "x-gzip";
    if (!isGzip && name !== "*") continue;
    const weight = params
      .map((p) => p.replace(/\s/g, ""))
      .find((p) => p.startsWith("q="));
    const parsed = weight ? Number(weight.slice(2)) : 1;
    const q = Number.isNaN(parsed) ? 0 : parsed;
    if (isGzip) gzip = q;
    else star = q;
  }
  return (gzip ?? star ?? 0) > 0;
}

const etags = (value: string) =>
  value.split(",").map((t) => t.trim().replace(/^W\//, ""));

function preconditionStatus(
  h: Headers,
  obj: R2Object,
  etag: string,
): 200 | 304 | 412 {
  const uploaded = Math.floor(obj.uploaded.getTime() / 1000) * 1000;
  const date = (name: string) => Date.parse(h.get(name) ?? "");
  const ifMatch = h.get("if-match");
  if (ifMatch !== null && ifMatch.trim() !== "*") {
    if (!etags(ifMatch).includes(etag)) return 412;
  }
  const unmodifiedSince = date("if-unmodified-since");
  if (ifMatch === null && uploaded > unmodifiedSince) return 412;
  const ifNoneMatch = h.get("if-none-match");
  if (ifNoneMatch !== null) {
    const tags = etags(ifNoneMatch);
    return tags.includes("*") || tags.includes(etag) ? 304 : 200;
  }
  return uploaded <= date("if-modified-since") ? 304 : 200;
}

type Trace = { outcome: string; marked: boolean };

export async function handleData(
  request: Request,
  env: DataEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const trace: Trace = { outcome: "bypass", marked: false };
  const response = await serve(request, env, ctx, trace);
  response.headers.set(
    DIAGNOSTIC,
    `${trace.outcome}; marked=${trace.marked}; ae=${request.headers.get("accept-encoding") ?? ""}`,
  );
  return response;
}

async function serve(
  request: Request,
  env: DataEnv,
  ctx: ExecutionContext,
  trace: Trace,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD" },
    });
  }
  const url = new URL(request.url);
  const key = dataKey(url.pathname);
  if (!key) return notFound();

  const h = request.headers;
  const rangeHeader = h.get("range");
  const plain =
    request.method === "GET" &&
    rangeHeader === null &&
    !h.has("if-none-match") &&
    !h.has("if-modified-since") &&
    !h.has("if-match") &&
    !h.has("if-unmodified-since");
  const wantsGzip = acceptsGzip(h.get("accept-encoding"));
  const path = key.split("/").map(encodeURIComponent).join("/");
  const cacheKey = new Request(
    `${url.origin}/data/${path}?ae=${wantsGzip ? "gzip2" : "identity2"}`,
  );
  if (plain) {
    const cached = await caches.default.match(cacheKey);
    const hit = cached && revive(cached, wantsGzip);
    trace.outcome = hit ? "hit" : cached ? "unusable" : "miss";
    trace.marked = cached?.headers.get(MARKER) === STORED;
    if (hit) return hit;
  }

  let range: ByteRange | undefined;
  if (rangeHeader !== null) {
    const head = await env.DATA.head(key);
    if (!head) return notFound();
    if (!head.httpMetadata?.contentEncoding) {
      const parsed = parseRange(rangeHeader, head.size);
      if (parsed === "unsatisfiable") return rangeNotSatisfiable(head.size);
      if (parsed !== "ignore") range = parsed;
    }
  }

  const obj = await env.DATA.get(key, { range });
  if (!obj) return notFound();

  const stored = obj.httpMetadata?.contentEncoding?.toLowerCase();
  const decode = stored === STORED && !wantsGzip;
  if (stored && stored !== STORED) {
    await obj.body.cancel();
    return new Response("unsupported content encoding", { status: 500 });
  }
  const etag = decode ? obj.httpEtag.replace(/"$/, '-id"') : obj.httpEtag;
  const vary: Record<string, string> = stored
    ? { vary: "Accept-Encoding" }
    : {};

  const status = preconditionStatus(h, obj, etag);
  if (status !== 200) {
    await obj.body.cancel();
    if (status === 412) return new Response(null, { status });
    return new Response(null, {
      status,
      headers: {
        etag,
        ...vary,
        "cache-control": cacheControl(key),
        "last-modified": obj.uploaded.toUTCString(),
      },
    });
  }

  const headers = new Headers({
    etag,
    ...vary,
    "cache-control": cacheControl(key),
    "content-type": contentType(obj, key),
    "last-modified": obj.uploaded.toUTCString(),
  });
  if (!stored) headers.set("accept-ranges", "bytes");
  if (stored && !decode) headers.set("content-encoding", STORED);
  if (range) {
    const last = range.offset + range.length - 1;
    headers.set("content-range", `bytes ${range.offset}-${last}/${obj.size}`);
  }
  if (!decode) {
    headers.set("content-length", String(range ? range.length : obj.size));
  }

  const init: ResponseInit = { status: range ? 206 : 200, headers };
  if (stored && !decode) init.encodeBody = "manual";

  if (request.method === "HEAD") {
    await obj.body.cancel();
    return new Response(null, init);
  }

  const body = decode
    ? obj.body.pipeThrough(new DecompressionStream(STORED))
    : obj.body;
  if (!plain) return new Response(body, init);
  const [served, kept] = body.tee();
  ctx.waitUntil(
    caches.default.put(cacheKey, new Response(kept, cacheInit(init))),
  );
  return new Response(served, init);
}

const DIAGNOSTIC = "x-words-cache";

const MARKER = "x-words-encoding";
const TYPE = "x-words-type";
const NO_TRANSFORM = ", no-transform";

function cacheInit(init: ResponseInit): ResponseInit {
  const headers = new Headers(init.headers);
  if (headers.get("content-encoding") !== STORED) return init;
  headers.delete("content-encoding");
  headers.set(MARKER, STORED);
  headers.set(TYPE, headers.get("content-type") ?? "");
  headers.set("content-type", "application/octet-stream");
  headers.set(
    "cache-control",
    `${headers.get("cache-control") ?? ""}${NO_TRANSFORM}`,
  );
  return { status: init.status, headers };
}

function revive(cached: Response, wantsGzip: boolean): Response | null {
  const headers = new Headers(cached.headers);
  const marked = headers.get(MARKER) === STORED;
  if (marked && !wantsGzip) return null;
  if (!marked)
    return new Response(cached.body, { status: cached.status, headers });
  headers.delete(MARKER);
  headers.set("content-type", headers.get(TYPE) ?? "application/octet-stream");
  headers.delete(TYPE);
  const control = headers.get("cache-control") ?? "";
  headers.set("cache-control", control.replace(NO_TRANSFORM, ""));
  headers.set("content-encoding", STORED);
  return new Response(cached.body, {
    status: cached.status,
    headers,
    encodeBody: "manual",
  });
}
