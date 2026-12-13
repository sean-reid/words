/// <reference types="vitest/config" />
import { createReadStream, existsSync } from "node:fs";
import { join, normalize } from "node:path";
import { defineConfig, type Plugin } from "vite";

// Dev only: serves the tool's output from $MAP_DATA at /__data/<name>/<file> for map.html.
function mapData(): Plugin {
  return {
    name: "map-data",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__data", (req, res, next) => {
        const root = process.env.MAP_DATA;
        const file =
          root && normalize(join(root, decodeURIComponent(req.url ?? "")));
        if (!root || !file?.startsWith(normalize(root)) || !existsSync(file))
          return next();
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  build: { target: "es2023", assetsInlineLimit: 0 },
  plugins: [mapData()],
  test: { include: ["tests/unit/**/*.test.ts"] },
});
