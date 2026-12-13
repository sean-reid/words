import { describe, expect, it } from "vitest";
import worker from "../../worker/index";

const assets = {
  fetch: async () => new Response("asset"),
} as unknown as Fetcher;
const env = { ASSETS: assets };
const call = (path: string) =>
  worker.fetch(new Request(`https://words.test${path}`), env);

describe("worker", () => {
  it("answers health", async () => {
    const res = await call("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("404s unknown api paths", async () => {
    expect((await call("/api/nope")).status).toBe(404);
  });

  it("hands everything else to assets", async () => {
    expect(await (await call("/webster-1913")).text()).toBe("asset");
  });
});
