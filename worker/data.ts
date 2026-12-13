export interface DataEnv {
  DATA: R2Bucket;
}

const IMMUTABLE = "public, max-age=31536000, immutable";
const POINTER = "public, max-age=60";
const TYPES: Record<string, string> = {
  json: "application/json",
  bin: "application/octet-stream",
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

function rangeInfo(
  obj: R2ObjectBody,
  requested: boolean,
): { length: number; header: string } | null {
  const r = obj.range;
  if (!requested || !r) return null;
  let start: number;
  let length: number;
  if ("suffix" in r) {
    length = Math.min(r.suffix, obj.size);
    start = obj.size - length;
  } else {
    start = r.offset ?? 0;
    length = r.length ?? obj.size - start;
  }
  if (start === 0 && length === obj.size) return null;
  return { length, header: `bytes ${start}-${start + length - 1}/${obj.size}` };
}

function unsatisfiable(header: string, size: number): boolean {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return false;
  if (m[1] === "") return Number(m[2]) === 0 || size === 0;
  const start = Number(m[1]);
  if (m[2] !== "" && Number(m[2]) < start) return false;
  return start >= size;
}

const rangeNotSatisfiable = (size: number) =>
  new Response(null, {
    status: 416,
    headers: { "content-range": `bytes */${size}` },
  });

function preconditionStatus(h: Headers, obj: R2Object): 304 | 412 {
  const ifMatch = h.get("if-match");
  if (ifMatch !== null && ifMatch.trim() !== "*") {
    const tags = ifMatch.split(",").map((t) => t.trim().replace(/^W\//, ""));
    if (!tags.includes(obj.httpEtag)) return 412;
  }
  const since = Date.parse(h.get("if-unmodified-since") ?? "");
  if (!Number.isNaN(since) && obj.uploaded.getTime() > since) return 412;
  return 304;
}

export async function handleData(
  request: Request,
  env: DataEnv,
  ctx: ExecutionContext,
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
  const encoded = key.split("/").map(encodeURIComponent).join("/");
  const cacheKey = new Request(`${url.origin}/data/${encoded}`);
  if (plain) {
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;
  }

  if (rangeHeader !== null) {
    const head = await env.DATA.head(key);
    if (!head) return notFound();
    if (unsatisfiable(rangeHeader, head.size)) {
      return rangeNotSatisfiable(head.size);
    }
  }

  let obj: R2Object | R2ObjectBody | null;
  try {
    obj = await env.DATA.get(key, { onlyIf: h, range: h });
  } catch (err) {
    if (rangeHeader === null) throw err;
    const head = await env.DATA.head(key);
    return head ? rangeNotSatisfiable(head.size) : notFound();
  }
  if (!obj) return notFound();

  if (!("body" in obj)) {
    const status = preconditionStatus(h, obj);
    if (status === 412) return new Response(null, { status });
    return new Response(null, {
      status,
      headers: {
        etag: obj.httpEtag,
        "cache-control": cacheControl(key),
        "last-modified": obj.uploaded.toUTCString(),
      },
    });
  }

  const headers = new Headers({
    etag: obj.httpEtag,
    "accept-ranges": "bytes",
    "cache-control": cacheControl(key),
    "content-type": contentType(obj, key),
    "last-modified": obj.uploaded.toUTCString(),
  });
  const range = rangeInfo(obj, rangeHeader !== null);
  if (range) headers.set("content-range", range.header);
  headers.set("content-length", String(range ? range.length : obj.size));

  if (request.method === "HEAD") {
    await obj.body.cancel();
    return new Response(null, { status: range ? 206 : 200, headers });
  }

  const res = new Response(obj.body, { status: range ? 206 : 200, headers });
  if (plain) ctx.waitUntil(caches.default.put(cacheKey, res.clone()));
  return res;
}
