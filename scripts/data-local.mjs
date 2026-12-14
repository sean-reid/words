import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { buildResult } from "./data-ci.mjs";
import { mergeIndex } from "./data-index.mjs";
import { publishDict } from "./publish-data.mjs";

const BIN = "tools/wordgraph/target/release/wordgraph";
const usage = `usage: data-local.mjs <id>=<source> ...
  ids are the matrix ids in .github/workflows/data.yml
  WORDS_DATA is the output directory (default node_modules/.cache/words-data)`;

async function main() {
  const pairs = process.argv.slice(2).map((a) => a.split(/=(.*)/s));
  if (pairs.length === 0 || pairs.some(([id, src]) => !id || !src)) {
    throw new Error(usage);
  }
  const root = resolve(
    process.env.WORDS_DATA ?? "node_modules/.cache/words-data",
  );
  const version = `${new Date().toISOString().slice(0, 10)}.0`;
  const work = mkdtempSync(join(tmpdir(), "words-data-"));
  const manifest = ["--release", "--locked", "--manifest-path"];
  const built = spawnSync(
    "cargo",
    ["build", ...manifest, "tools/wordgraph/Cargo.toml"],
    { stdio: "inherit" },
  );
  if (built.status !== 0) throw new Error("cargo build failed");
  const put = async (key, file) => {
    const dest = join(root, key);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file, dest);
  };
  try {
    const results = [];
    for (const [id, source] of pairs) {
      const run = spawnSync(BIN, [id, resolve(source), join(work, id)], {
        stdio: "inherit",
      });
      if (run.status !== 0) throw new Error(`wordgraph failed for ${id}`);
      const published = await publishDict(join(work, id), id, {}, put);
      results.push(
        buildResult({
          id,
          status: "built",
          outDir: join(work, id),
          published,
          plan: { key: "local", sourceSha: "local" },
        }),
      );
    }
    const { index } = mergeIndex({ previous: null, results, version });
    const latest = join(work, "latest.json");
    writeFileSync(latest, JSON.stringify(index));
    await put("latest.json", latest);
    console.log(`wrote ${root}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(`error: ${e.message}`);
  process.exit(1);
});
