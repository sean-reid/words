import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { isGzip, resolveDataFile } from "../../scripts/dev-data";

const root = mkdtempSync(join(tmpdir(), "devdata-"));
mkdirSync(join(root, "v", "demo"), { recursive: true });
writeFileSync(join(root, "latest.json"), "{}");
writeFileSync(join(root, "v", "demo", "meta.json"), "{}");
mkdirSync(join(root + "-other"), { recursive: true });
writeFileSync(join(root + "-other", "secret.json"), "{}");

describe("isGzip", () => {
  it("tells a gzipped .bin from a raw one", () => {
    writeFileSync(join(root, "packed.bin"), gzipSync("WGW1 words"));
    writeFileSync(join(root, "raw.bin"), "WGW1 words");
    writeFileSync(join(root, "tiny.bin"), "x");
    expect(isGzip(join(root, "packed.bin"))).toBe(true);
    expect(isGzip(join(root, "raw.bin"))).toBe(false);
    expect(isGzip(join(root, "tiny.bin"))).toBe(false);
  });
});

describe("resolveDataFile", () => {
  it("finds files under the root", () => {
    expect(resolveDataFile(root, "/data/latest.json")).toBe(
      join(root, "latest.json"),
    );
    expect(resolveDataFile(root, "/data/v/demo/meta.json")).toBe(
      join(root, "v", "demo", "meta.json"),
    );
  });

  it.each([
    "/data/../" + "x",
    "/data/%2e%2e/%2e%2e/etc/passwd",
    "/data/v/../../latest.json",
    "/data/v/demo",
    "/data/",
    "/data/missing.json",
    "/data/%E0%A4%A",
    "/data/latest.json%00",
    "/elsewhere/latest.json",
  ])("refuses %s", (p) => {
    expect(resolveDataFile(root, p)).toBeNull();
  });

  it("refuses a sibling directory sharing the root's prefix", () => {
    const name = root.split("/").pop();
    expect(
      resolveDataFile(root, `/data/../${name}-other/secret.json`),
    ).toBeNull();
  });
});
