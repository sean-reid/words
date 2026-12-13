import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = process.env.PORT ?? "8787";
const VERSION = "2026-01-01.1";
const ID = "webster-1913";
const BIN = "tools/wordgraph/target/release/wordgraph";

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
}

function seed() {
  if (!existsSync(BIN)) {
    run("cargo", [
      "build",
      "--release",
      "--locked",
      "--manifest-path",
      "tools/wordgraph/Cargo.toml",
    ]);
  }
  const out = mkdtempSync(join(tmpdir(), "words-e2e-"));
  try {
    run(BIN, [
      ID,
      "tools/wordgraph/tests/fixtures/webster-mini.txt",
      join(out, ID),
    ]);
    const publish = "scripts/publish-data.mjs";
    run("node", [publish, "dict", join(out, ID), ID, VERSION, "--local"]);
    run("node", [publish, "latest", VERSION, out, ID, "--local"]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

run("npm", ["run", "build"]);
seed();
const dev = spawn(
  "npx",
  ["wrangler", "dev", "--port", PORT, "--ip", "127.0.0.1"],
  { stdio: "inherit" },
);
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => dev.kill(sig));
}
dev.on("exit", (code) => process.exit(code ?? 0));
