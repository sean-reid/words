import { expect, type APIRequestContext } from "@playwright/test";

interface Entry {
  id: string;
  meta: string;
}

// The stored URL paths of a dictionary's files, as latest.json and meta.json name them.
export async function blobPaths(
  request: APIRequestContext,
  id: string,
): Promise<Map<string, string>> {
  const latest = await request.get("/data/latest.json");
  expect(latest.ok()).toBe(true);
  const { dictionaries } = (await latest.json()) as { dictionaries: Entry[] };
  const entry = dictionaries.find((d) => d.id === id)!;
  const meta = (await (
    await request.get(`/data/blobs/${entry.meta}`)
  ).json()) as { files: { file: string; sha256: string }[] };
  return new Map(meta.files.map((f) => [f.file, `/data/blobs/${f.sha256}`]));
}

export async function blobPath(
  request: APIRequestContext,
  id: string,
  file: string,
): Promise<string> {
  const path = (await blobPaths(request, id)).get(file);
  expect(path, `${id} lists ${file}`).toBeTruthy();
  return path!;
}
