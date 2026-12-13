import { createReadStream } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vite";

// Dev-only page over real wordgraph output: WORDGRAPH_OUT=<dir> npm run demo
export default defineConfig({
  root: "demo",
  build: { target: "es2023" },
  plugins: [
    {
      name: "demo-data",
      configureServer(server) {
        server.middlewares.use("/demo-data", (req, res, next) => {
          const dir = process.env.WORDGRAPH_OUT;
          const file = (req.url ?? "").replace(/^\/|\?.*$/g, "");
          if (!dir || !/^[a-z]+\.bin$/.test(file)) return next();
          res.setHeader("content-type", "application/octet-stream");
          createReadStream(join(dir, file)).on("error", next).pipe(res);
        });
      },
    },
  ],
});
