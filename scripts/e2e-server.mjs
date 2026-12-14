import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = process.env.PORT ?? "8787";
const VERSION = "2026-01-01.1";
const SOURCES = [
  ["webster-1913", "tools/wordgraph/tests/fixtures/webster-mini.txt"],
  ["shuowen", "tools/wordgraph/tests/fixtures/shuowen-mini.tar.gz"],
  ["wordnet", "tools/wordgraph/tests/fixtures/wordnet-senses"],
  ["wiktionary-ja", "tools/wordgraph/tests/fixtures/wiktionary-ja.jsonl"],
  ["wiktionary-zh", "tools/wordgraph/tests/fixtures/wiktionary-zh.jsonl"],
  ["wiktionary-vi", "tools/wordgraph/tests/fixtures/wiktionary-vi.jsonl"],
  ["reta-vortaro", "tools/wordgraph/tests/fixtures/revo-mini.tar.gz"],
];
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
    const publish = "scripts/publish-data.mjs";
    for (const [id, source] of SOURCES) {
      run(BIN, [id, source, join(out, id)]);
      run("node", [publish, "dict", join(out, id), id, VERSION, "--local"]);
    }
    const ids = SOURCES.map(([id]) => id);
    run("node", [publish, "latest", VERSION, out, ...ids, "--local"]);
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
