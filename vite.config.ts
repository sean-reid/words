/// <reference types="vitest/config" />
import { createReadStream, existsSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { devData } from "./scripts/dev-data.ts";

// Dev only: serves the tool's output from $MAP_DATA at /__data/<name>/<file> for map.html.
function mapData(): Plugin {
  return {
    name: "map-data",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__data", (req, res) => {
        const root = process.env.MAP_DATA && resolve(process.env.MAP_DATA);
        const notFound = () => {
          res.statusCode = 404;
          res.end();
        };
        let file: string;
        try {
          file = resolve(
            root ?? "",
            `.${decodeURIComponent(req.url ?? "").split("?")[0]}`,
          );
        } catch {
          return notFound();
        }
        const inside = root && !relative(root, file).startsWith("..");
        if (!inside || !existsSync(file) || !statSync(file).isFile()) {
          return notFound();
        }
        createReadStream(file)
          .on("error", () => {
            res.statusCode = 500;
            res.end();
          })
          .pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [
    devData(process.env.WORDS_DATA ?? "node_modules/.cache/words-data"),
    mapData(),
  ],
  build: { target: "es2023", assetsInlineLimit: 0 },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    globalSetup: ["tests/unit/global-setup.ts"],
  },
});
