import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tool = "tools/wordgraph/target/release/wordgraph";
const fixture = "tools/wordgraph/tests/fixtures/webster-mini.txt";

// Builds a fixture (webster-mini by default) with the release tool and returns its output dir.
export function buildFixture(input = fixture, id = "webster-1913") {
  if (!existsSync(tool)) return null;
  const out = mkdtempSync(join(tmpdir(), "wordgraph-"));
  execFileSync(tool, [id, input, out], { stdio: "ignore" });
  return out;
}
