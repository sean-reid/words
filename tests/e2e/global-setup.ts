import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { mapData } from "./fixtures/data-dir";

// Builds the webster-mini fixture with the tool, rebuilding when the binary is newer than the output.
export default function setup(): void {
  const tool = join("tools", "wordgraph");
  const bin = join(tool, "target", "release", "wordgraph");
  const out = join(mapData, "mini");
  const stamp = join(out, "metrics.bin");
  execFileSync(
    "cargo",
    [
      "build",
      "--release",
      "--locked",
      "--manifest-path",
      join(tool, "Cargo.toml"),
    ],
    { stdio: "inherit" },
  );
  if (existsSync(stamp) && statSync(stamp).mtimeMs > statSync(bin).mtimeMs)
    return;
  execFileSync(
    bin,
    ["webster-1913", join(tool, "tests", "fixtures", "webster-mini.txt"), out],
    { stdio: "inherit" },
  );
}
