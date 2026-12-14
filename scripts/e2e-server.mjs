import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = process.env.PORT ?? "8787";
const VERSION = "2026-01-01.1";
const SOURCES = [
  ["webster-1913", "tools/wordgraph/tests/fixtures/webster-mini.txt"],
  ["shuowen", "tools/wordgraph/tests/fixtures/shuowen-mini.tar.gz"],
  ["wordnet", "tools/wordgraph/tests/fixtures/wordnet-senses"],
];
const BIN = "tools/wordgraph/target/release/wordgraph";

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
}

// A ring of words, each defined by the next, so one set is larger than a page of the list.
function ring(file, size) {
  const name = (i) =>
    `w${i.toString(26).replace(/[0-9]/g, (d) => "qrstuvwxyz"[d])}`;
  const entries = Array.from({ length: size }, (_, i) => {
    const head = name(i);
    return `${head.toUpperCase()}\n${head[0].toUpperCase()}${head.slice(1)}, n. Etym: [Test.]\n\nDefn: Near ${name((i + 1) % size)}.\n`;
  });
  writeFileSync(
    file,
    `*** START OF THE PROJECT GUTENBERG EBOOK TEST ***\n\n${entries.join("\n")}\n*** END OF THE PROJECT GUTENBERG EBOOK TEST ***\n`,
  );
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
    const big = join(out, "ring.txt");
    ring(big, 450);
    run(BIN, ["webster-1913", big, join(out, "ring")]);
    const meta = join(out, "ring", "meta.json");
    const m = JSON.parse(readFileSync(meta, "utf8"));
    writeFileSync(meta, JSON.stringify({ ...m, id: "ring", name: "Ring" }));
    run("node", [
      publish,
      "dict",
      join(out, "ring"),
      "ring",
      VERSION,
      "--local",
    ]);
    const ids = [...SOURCES.map(([id]) => id), "ring"];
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
