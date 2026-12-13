import { createReadStream, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { Plugin } from "vite";

const TYPES: Record<string, string> = {
  json: "application/json",
  bin: "application/octet-stream",
  svg: "image/svg+xml",
};

export function resolveDataFile(root: string, pathname: string): string | null {
  let rest: string;
  try {
    rest = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (!rest.startsWith("/data/") || rest.includes("\0")) return null;
  const base = resolve(root);
  const file = resolve(base, rest.slice("/data/".length));
  if (!file.startsWith(base + sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

export function devData(root: string): Plugin {
  return {
    name: "words-dev-data",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "").split("?")[0] ?? "";
        if (!pathname.startsWith("/data/")) return next();
        const file = resolveDataFile(root, pathname);
        if (!file) {
          res.statusCode = 404;
          res.setHeader("content-type", "application/json");
          return res.end('{"error":"not found"}');
        }
        const ext = file.slice(file.lastIndexOf(".") + 1);
        res.setHeader("content-type", TYPES[ext] ?? "application/octet-stream");
        if (ext === "bin") res.setHeader("content-encoding", "gzip");
        res.setHeader("content-length", String(statSync(file).size));
        const stream = createReadStream(file);
        stream.on("error", () => res.destroy());
        stream.pipe(res);
      });
    },
  };
}
