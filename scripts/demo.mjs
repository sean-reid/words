import { spawn } from "node:child_process";
import { buildFixture } from "./fixture.mjs";

const out = process.env.WORDGRAPH_OUT ?? buildFixture();
if (!out) {
  console.error(
    "build the tool first: cargo build --release --manifest-path tools/wordgraph/Cargo.toml",
  );
  process.exit(1);
}
spawn(
  "npx",
  ["vite", "--config", "vite.demo.config.ts", ...process.argv.slice(2)],
  {
    stdio: "inherit",
    env: { ...process.env, WORDGRAPH_OUT: out },
  },
).on("exit", (code) => process.exit(code ?? 0));
