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

export function dataKey(pathname: string): string | null {
  let rest: string;
  try {
    rest = decodeURIComponent(pathname.slice("/data/".length));
  } catch {
    return null;
  }
  if (rest.includes("\\")) return null;
  const segments = rest.split("/");
  if (segments.some((s) => s === "" || s.startsWith("."))) return null;
  return rest;
}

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
  const plain =
    request.method === "GET" &&
    !h.has("range") &&
    !h.has("if-none-match") &&
    !h.has("if-modified-since") &&
    !h.has("if-match") &&
    !h.has("if-unmodified-since");
  const cacheKey = new Request(url.origin + url.pathname);
  if (plain) {
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;
  }

  const obj = await env.DATA.get(key, { onlyIf: h, range: h });
  if (!obj) return notFound();

  const headers = new Headers({
    etag: obj.httpEtag,
    "accept-ranges": "bytes",
    "cache-control": key === "latest.json" ? POINTER : IMMUTABLE,
    "content-type": contentType(obj, key),
    "last-modified": obj.uploaded.toUTCString(),
  });

  if (!("body" in obj)) {
    const conditional = h.has("if-none-match") || h.has("if-modified-since");
    return new Response(null, { status: conditional ? 304 : 412, headers });
  }

  const range = rangeInfo(obj, h.has("range"));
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
