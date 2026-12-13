import { rmSync } from "node:fs";
import { buildFixture } from "../../scripts/fixture.mjs";

export default function setup() {
  if (process.env.WORDGRAPH_OUT) return;
  const out = buildFixture();
  if (!out) {
    console.warn(
      "wordgraph release binary not found: fixture suites are skipped (cargo build --release --manifest-path tools/wordgraph/Cargo.toml)",
    );
    return;
  }
  process.env.WORDGRAPH_OUT = out;
  return () => rmSync(out, { recursive: true, force: true });
}
