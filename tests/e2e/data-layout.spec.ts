import { expect, test, type APIRequestContext } from "@playwright/test";

const BLOB = /^\/data\/blobs\/[0-9a-f]{64}$/;
const DEFINITION = "A bright point of light in the sky, like the sun.";

interface FileInfo {
  file: string;
  sha256: string;
}

interface Entry {
  id: string;
  meta: string;
  thumb: string;
  inputKey: string;
}

async function index(request: APIRequestContext) {
  const res = await request.get("/data/latest.json");
  expect(res.ok()).toBe(true);
  return (await res.json()) as { version: string; dictionaries: Entry[] };
}

async function files(request: APIRequestContext, entry: Entry) {
  const res = await request.get(`/data/blobs/${entry.meta}`);
  return ((await res.json()) as { files: FileInfo[] }).files;
}

test("the app loads a dictionary and a definition shard from blobs named by latest.json", async ({
  page,
  request,
}) => {
  const idx = await index(request);
  const entry = idx.dictionaries.find((d) => d.id === "webster-1913")!;
  expect(entry.meta).toMatch(/^[0-9a-f]{64}$/);
  expect(entry.inputKey).toBeTruthy();
  const listed = await files(request, entry);
  const hash = (name: string) => listed.find((f) => f.file === name)!.sha256;

  const urls: string[] = [];
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith("/data/")) urls.push(pathname);
  });
  await page.goto("/webster-1913/star");
  await expect(page.locator("#word .ws-def li")).toHaveText(DEFINITION);

  expect(urls).toContain(`/data/blobs/${entry.meta}`);
  expect(urls).toContain(`/data/blobs/${hash("defs/000.bin")}`);
  for (const name of ["words.bin", "graph.bin", "layout.bin", "metrics.bin"]) {
    expect(urls).toContain(`/data/blobs/${hash(name)}`);
  }
  const others = urls.filter((u) => u !== "/data/latest.json");
  expect(others.every((u) => BLOB.test(u))).toBe(true);
});

test("the home page shows each thumbnail from its blob", async ({
  page,
  request,
}) => {
  const idx = await index(request);
  await page.goto("/");
  const imgs = page.locator("ul.dicts img");
  await expect(imgs).toHaveCount(idx.dictionaries.length);
  for (const d of idx.dictionaries) {
    await expect(
      page.locator(`ul.dicts img[src$="/data/blobs/${d.thumb}"]`),
    ).toHaveCount(1);
  }
  await expect
    .poll(() =>
      imgs.evaluateAll((all) =>
        all.every((i) => (i as HTMLImageElement).naturalWidth > 0),
      ),
    )
    .toBe(true);
});

test("an old-shape latest.json still loads from the versioned paths", async ({
  page,
  request,
}) => {
  const idx = await index(request);
  const listed = new Map<string, FileInfo[]>();
  for (const d of idx.dictionaries) listed.set(d.id, await files(request, d));
  const old = {
    version: "2026-01-01.1",
    dictionaries: idx.dictionaries.map((d) => {
      const rest: Record<string, unknown> = { ...d };
      for (const k of ["meta", "thumb", "inputKey", "sourceSha"])
        delete rest[k];
      return rest;
    }),
  };
  const served: string[] = [];
  await page.route("**/data/latest.json", (r) => r.fulfill({ json: old }));
  await page.route("**/data/2026-01-01.1/**", async (route) => {
    const [id, ...rest] = new URL(route.request().url()).pathname
      .replace("/data/2026-01-01.1/", "")
      .split("/");
    const file = rest.join("/");
    served.push(`${id}/${file}`);
    const entry = idx.dictionaries.find((d) => d.id === id)!;
    const hash =
      file === "meta.json"
        ? entry.meta
        : listed.get(id!)!.find((f) => f.file === file)!.sha256;
    await route.fulfill({
      response: await route.fetch({
        url: new URL(`/data/blobs/${hash}`, route.request().url()).href,
      }),
    });
  });
  await page.goto("/webster-1913/star");
  await expect(page.locator("#word .ws-def li")).toHaveText(DEFINITION);
  expect(served).toContain("webster-1913/meta.json");
  expect(served).toContain("webster-1913/defs/000.bin");
});
