import { createLoader, type Progress } from "./data";
import {
  dictPage,
  errorPage,
  indexPage,
  loadingPage,
  notFoundPage,
  shortName,
  tabs,
} from "./pages";
import { type Route, startRouter } from "./router";
import { dataset, route as routeStore, settings } from "./state";
import { footer, legend, ranks, rings, summary } from "./summary";

const loader = createLoader();

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T | null;

export function startApp(): void {
  const main = $("app")!;
  const nav = $("tabs")!;
  let shown: string | null = null;
  let shownShort = "";
  let token = 0;

  const title = (...parts: string[]) =>
    (document.title = [...parts, "words"].join(" · "));

  function fail(what: string, retry: () => void): void {
    shown = null;
    main.innerHTML = errorPage(what);
    main.querySelector("[data-retry]")?.addEventListener("click", retry);
  }

  async function showIndex(mine: number): Promise<void> {
    title();
    dataset.set(null);
    shown = null;
    main.innerHTML = loadingPage();
    try {
      const index = await loader.index();
      if (mine !== token) return;
      main.innerHTML = indexPage(index, loader.thumbUrl);
      nav.innerHTML = tabs(index, null);
      for (const img of main.querySelectorAll("img")) {
        img.addEventListener("error", () => (img.style.visibility = "hidden"));
      }
    } catch {
      if (mine === token) fail("the dictionaries", () => render(current));
    }
  }

  async function showDict(r: Route & { kind: "dict" | "word" }, mine: number) {
    if (shown === r.dict) {
      title(...(r.kind === "word" ? [r.word] : []), shownShort);
      return;
    }
    try {
      if (!main.querySelector(".dict")) main.innerHTML = loadingPage();
      const index = await loader.index();
      if (mine !== token) return;
      const d = index.dictionaries.find((x) => x.id === r.dict);
      nav.innerHTML = tabs(index, d?.id ?? null);
      if (!d) {
        title("Not found");
        shown = null;
        dataset.set(null);
        main.innerHTML = notFoundPage();
        return;
      }
      shown = d.id;
      shownShort = shortName(d);
      dataset.set(null);
      main.innerHTML = dictPage(d);
      title(...(r.kind === "word" ? [r.word] : []), shownShort);
      const progress = $("progress")!;
      const meta = await loader.meta(d.id);
      if (mine !== token) return;
      mountSummary(meta);
      const onProgress = ({ loaded, total }: Progress) => {
        const pct = total > 0 ? Math.min(100, (loaded / total) * 100) : 0;
        progress.textContent = `Loading ${pct.toFixed(0)}%`;
      };
      const data = await loader.dataset(d.id, onProgress);
      if (mine !== token) return;
      progress.textContent = "";
      dataset.set(data);
    } catch {
      if (mine === token) fail("this dictionary", () => render(current));
    }
  }

  function mountSummary(meta: Parameters<typeof summary>[0]): void {
    $("legend")!.innerHTML = legend(meta);
    $("summary")!.innerHTML = summary(meta, settings.get().functionWords);
    $("foot")!.innerHTML = footer(meta);
    const box = $<HTMLInputElement>("function-words")!;
    box.addEventListener("change", () =>
      settings.set({ functionWords: box.checked }),
    );
    const off = settings.subscribe(({ functionWords }) => {
      const list = $("ranks");
      if (!list || !list.isConnected) return off();
      box.checked = functionWords;
      list.innerHTML = ranks(meta, functionWords);
      $("rings")!.innerHTML = rings(meta, functionWords);
    });
  }

  let current: Route = { kind: "index" };
  function render(r: Route): void {
    current = r;
    const mine = ++token;
    routeStore.set(r);
    if (r.kind === "index" || r.kind === "notfound" || r.dict !== shown) {
      window.scrollTo(0, 0);
    }
    if (r.kind === "index") void showIndex(mine);
    else if (r.kind === "notfound") {
      title("Not found");
      shown = null;
      dataset.set(null);
      nav.innerHTML = "";
      main.innerHTML = notFoundPage();
    } else void showDict(r, mine);
  }

  startRouter(render);
}
