import { readFileSync } from "node:fs";
import http from "node:http";
import { Miniflare } from "miniflare";
import ts from "typescript";

const wrapper = `import worker from "./index.js";
export default {
  fetch(req, env, ctx) {
    const headers = new Headers();
    const ae = req.headers.get("x-ae");
    if (ae !== null) headers.set("accept-encoding", ae);
    return worker.fetch(new Request(req.url, { method: req.method, headers }), env, ctx);
  },
};`;

const js = (file: string) =>
  ts
    .transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    })
    .outputText.replace(/from "\.\/data"/, 'from "./data.js"');

export interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

export interface Workerd {
  bucket: R2Bucket;
  get(path: string, acceptEncoding?: string): Promise<Reply>;
  dispose(): Promise<void>;
}

export async function startWorkerd(): Promise<Workerd> {
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: "words",
          compatibilityDate: "2026-12-01",
          manifest: {
            mainModule: "wrap.js",
            modules: {
              "wrap.js": { type: "esm", contents: wrapper },
              "index.js": { type: "esm", contents: js("worker/index.ts") },
              "data.js": { type: "esm", contents: js("worker/data.ts") },
            },
          },
          env: {
            DATA: { type: "r2", name: "words" },
            ASSETS: { type: "json", value: {} },
          },
        },
      },
    ],
  } as never);
  const url = await mf.ready;
  const bucket = (await mf.getR2Bucket("DATA")) as unknown as R2Bucket;
  const get = (path: string, acceptEncoding?: string) =>
    new Promise<Reply>((resolve, reject) => {
      const headers: Record<string, string> = {};
      if (acceptEncoding !== undefined) headers["x-ae"] = acceptEncoding;
      http
        .get({ host: url.hostname, port: url.port, path, headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            }),
          );
          res.on("error", reject);
        })
        .on("error", reject);
    });
  return { bucket, get, dispose: () => mf.dispose() };
}
