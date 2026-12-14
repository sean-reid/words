import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { dirname, join } from "node:path";

export const VERSION = "2026-12-12.1";

export function laidOut(out: string, id = "webster-1913"): string {
  const root = mkdtempSync(join(tmpdir(), "bucket-"));
  const dir = join(root, VERSION, id);
  mkdirSync(dir, { recursive: true });
  const meta = JSON.parse(readFileSync(join(out, "meta.json"), "utf8"));
  for (const f of [
    "meta.json",
    ...meta.files.map((x: { file: string }) => x.file),
  ]) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    copyFileSync(join(out, f), join(dir, f));
  }
  const keys = ["name", "url", "licence", "nodes", "edges", "kernel", "core"];
  const summary = Object.fromEntries(keys.map((k) => [k, meta[k]]));
  writeFileSync(
    join(root, "latest.json"),
    JSON.stringify({ version: VERSION, dictionaries: [{ id, ...summary }] }),
  );
  return root;
}

const SUMMARY = ["name", "url", "licence", "nodes", "edges", "kernel", "core"];

export function laidOutBlobs(out: string, id = "webster-1913"): string {
  const root = mkdtempSync(join(tmpdir(), "bucket-"));
  mkdirSync(join(root, "blobs"));
  const store = (bytes: Buffer): string => {
    const hash = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(root, "blobs", hash), bytes);
    return hash;
  };
  const meta = JSON.parse(readFileSync(join(out, "meta.json"), "utf8"));
  for (const f of meta.files as { file: string }[]) {
    store(readFileSync(join(out, f.file)));
  }
  const thumb = meta.files.find(
    (f: { file: string }) => f.file === "thumb.svg",
  ).sha256;
  const entry = {
    id,
    ...Object.fromEntries(SUMMARY.map((k) => [k, meta[k]])),
    meta: store(readFileSync(join(out, "meta.json"))),
    thumb,
    inputKey: "k",
    sourceSha: "s",
  };
  writeFileSync(
    join(root, "latest.json"),
    JSON.stringify({ version: VERSION, dictionaries: [entry] }),
  );
  return root;
}

export interface Bucket {
  base: string;
  hits: string[];
  down: { value: boolean; match: RegExp | null };
  chunked: { value: boolean };
  gzip: { value: boolean };
  close(): Promise<void>;
}

export async function serve(root: string): Promise<Bucket> {
  const hits: string[] = [];
  const down = { value: false, match: null as RegExp | null };
  const chunked = { value: false };
  const gzip = { value: false };
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? "").split("?")[0]!;
    hits.push(path);
    if (down.value && (!down.match || down.match.test(path))) {
      res.statusCode = 503;
      return res.end();
    }
    try {
      let body = readFileSync(join(root, path.replace(/^\/data\//, "")));
      const packable =
        path.endsWith(".bin") ||
        (path.includes("/blobs/") && ![0x7b, 0x3c].includes(body[0] ?? 0));
      if (gzip.value && packable) {
        body = gzipSync(body, { level: 9 });
        res.setHeader("content-encoding", "gzip");
      }
      if (!chunked.value) res.setHeader("content-length", body.length);
      const half = Math.ceil(body.length / 2);
      res.write(body.subarray(0, half));
      setTimeout(() => res.end(body.subarray(half)), 2);
    } catch {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  return {
    base: `http://127.0.0.1:${port}/data`,
    hits,
    down,
    chunked,
    gzip,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
