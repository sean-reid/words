import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VERSION = "2026-01-01.1";
const ID = "webster-1913";
const BIN = "tools/wordgraph/target/release/wordgraph";

function run(cmd: string, args: string[]): void {
  const r = spawnSync(cmd, args, { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
}

export default function seed(): void {
  const out = mkdtempSync(join(tmpdir(), "words-e2e-"));
  run("cargo", [
    "build",
    "--release",
    "--locked",
    "--manifest-path",
    "tools/wordgraph/Cargo.toml",
  ]);
  run(BIN, [
    ID,
    "tools/wordgraph/tests/fixtures/webster-mini.txt",
    join(out, ID),
  ]);
  const publish = "scripts/publish-data.mjs";
  run("node", [publish, "dict", join(out, ID), ID, VERSION, "--local"]);
  run("node", [publish, "latest", VERSION, out, ID, "--local"]);
}
