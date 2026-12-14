import { createLoader, type Dataset, type Meta, type Progress } from "./data";
import {
  dictPage,
  errorPage,
  mapError,
  indexPage,
  loadingPage,
  notFoundPage,
} from "./pages";
import { mountPicker } from "./picker";
import { shortName } from "./registry";
import { type Cause, type Route, carrySearch, startRouter } from "./router";
import { parseSelection, sameSelection, setSearch } from "./sets";
import { activeSet, dataset, route as routeStore, settings } from "./state";
import {
  fitBar,
  footer,
  legend,
  markBar,
  ranks,
  rings,
  summary,
} from "./summary";

const loader = createLoader();

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T | null;

export function startApp(): void {
  const main = $("app")!;
  const picker = mountPicker($("picker")!, loader.thumbUrl);
  loader.index().then(picker.setIndex, picker.fail);
  let shown: string | null = null;
  let shownShort = "";
  let token = 0;
  let page = 0;
  let unsubscribe: (() => void) | undefined;
  let stopExplorer: (() => void) | undefined;
  let current: Route = { kind: "index" };
  let cause: Cause = "load";
  const search = $<HTMLInputElement>("search")!;

  const lockSearch = (reason: string | null) => {
    search.disabled = reason !== null;
    search.placeholder = reason ?? "Find a word";
    search.title = reason ?? "";
    if (reason !== null) search.value = "";
  };
  lockSearch("Open a dictionary to search");
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && search.getAttribute("aria-expanded") !== "true") {
      search.blur();
    }
  });

  const title = (...parts: string[]) =>
    (document.title = [...parts, "words"].join(" · "));

  const focusHeading = () => {
    if (cause === "pop") return;
    main.querySelector<HTMLElement>("#word h1, h1")?.focus({
      preventScroll: true,
    });
  };

  function leavePage(): number {
    unsubscribe?.();
    unsubscribe = undefined;
    stopExplorer?.();
    stopExplorer = undefined;
    delete document.documentElement.dataset.dict;
    lockSearch("Open a dictionary to search");
    return ++page;
  }

  function fail(what: string): void {
    leavePage();
    shown = null;
    main.innerHTML = errorPage(what);
    main
      .querySelector("[data-retry]")
      ?.addEventListener("click", () => render(current, "nav"));
  }

  async function showIndex(mine: number): Promise<void> {
    title();
    dataset.set(null);
    shown = null;
    leavePage();
    main.innerHTML = loadingPage();
    try {
      const index = await loader.index();
      if (mine !== token) return;
      main.innerHTML = indexPage(index, loader.thumbUrl);
      picker.setIndex(index);
      picker.setCurrent(null);
      focusHeading();
      for (const img of main.querySelectorAll("img")) {
        img.addEventListener("error", () => (img.style.visibility = "hidden"));
      }
    } catch {
      if (mine === token) fail("the dictionaries");
    }
  }

  const fit = new ResizeObserver(() => {
    const box = $("legend");
    if (box) fitBar(box);
  });

  const markPressed = () => {
    const key = activeSet.get()?.set.key;
    markBar(main, activeSet.get());
    for (const b of main.querySelectorAll<HTMLElement>(
      "[aria-pressed][data-set]",
    )) {
      const on =
        b.dataset.set === key ||
        (b.dataset.set === "islands" && key === "island");
      b.setAttribute("aria-pressed", String(on));
    }
  };

  main.addEventListener("click", (e) => {
    const more = (e.target as Element).closest<HTMLElement>("[data-expand]");
    if (more) {
      const chain = more.closest("section")!.querySelector(".chain")!;
      const open = more.getAttribute("aria-expanded") !== "true";
      chain.querySelector<HTMLElement>("[data-rest]")!.hidden = !open;
      chain.querySelector<HTMLElement>("[data-gap]")!.hidden = open;
      more.setAttribute("aria-expanded", String(open));
      more.dataset.label ??= more.innerHTML;
      if (open) more.textContent = "Show fewer";
      else more.innerHTML = more.dataset.label;
      return;
    }
    const b = (e.target as Element).closest<HTMLElement>("button[data-set]");
    if (!b) return;
    const key = b.dataset.set!;
    const word = b.dataset.word ?? null;
    const cur = activeSet.get();
    const same = cur?.set.key === key && cur.word === word;
    router.navigate(location.pathname + (same ? "" : setSearch(key, word)));
    const map = $("map");
    if (!same && map && map.getBoundingClientRect().top < 0) {
      map.scrollIntoView({ block: "start" });
    }
  });

  function mountSummary(meta: Meta): void {
    const legendBox = $("legend")!;
    legendBox.innerHTML = legend(meta, activeSet.get());
    fit.disconnect();
    fit.observe(legendBox);
    for (const name of legendBox.querySelectorAll(".bar [data-band] > span"))
      fit.observe(name);
    $("summary")!.innerHTML = summary(meta, settings.get().functionWords);
    $("foot")!.innerHTML = footer(meta);
    const box = $<HTMLInputElement>("function-words")!;
    box.addEventListener("change", () =>
      settings.set({ functionWords: box.checked }),
    );
    unsubscribe?.();
    const stopSettings = settings.subscribe(({ functionWords }) => {
      box.checked = functionWords;
      $("ranks")!.innerHTML = ranks(meta, functionWords);
      $("rings")!.innerHTML = rings(meta, functionWords);
    });
    const stopSet = activeSet.subscribe(markPressed);
    markPressed();
    unsubscribe = () => {
      stopSettings();
      stopSet();
    };
  }

  async function load(id: string, mine: number): Promise<void> {
    try {
      const explorer = import("./explorer");
      explorer.catch(() => {});
      const meta = await loader.meta(id);
      if (mine !== page) return;
      mountSummary(meta);
      const progress = $("progress")!;
      const data = await loader.dataset(id, ({ loaded, total }: Progress) => {
        if (mine !== page) return;
        const pct = total > 0 ? Math.min(100, (loaded / total) * 100) : 0;
        progress.textContent = `Loading ${pct.toFixed(0)}%`;
      });
      if (mine !== page) return;
      progress.textContent = "";
      dataset.set(data);
      await attach(data, mine, () => explorer);
    } catch {
      if (mine === page) fail("this dictionary");
    }
  }

  async function attach(
    data: Dataset,
    mine: number,
    chunk: () => Promise<typeof import("./explorer")>,
  ): Promise<void> {
    const map = $("map")!;
    try {
      const { mountExplorer } = await chunk();
      if (mine !== page) return;
      stopExplorer = mountExplorer(
        {
          map,
          word: $("word")!,
          path: $("path")!,
          search,
          navigate: (path, replace) =>
            router.navigate(carrySearch(path, location), replace),
          leave: (path) => router.leave(path),
          route: routeStore,
          settings,
          set: $("set")!,
          activeSet,
          clearSet: () => router.navigate(location.pathname, true),
        },
        data,
      );
      lockSearch(null);
    } catch {
      if (mine !== page) return;
      map.innerHTML = mapError();
      map.querySelector("[data-retry]")?.addEventListener("click", () => {
        map.replaceChildren();
        void attach(data, mine, () => import("./explorer"));
      });
    }
  }

  async function showDict(r: Route & { kind: "dict" | "word" }, mine: number) {
    const heading = r.kind === "word" ? [r.word] : [];
    if (shown === r.dict) {
      title(...heading, shownShort);
      focusHeading();
      return;
    }
    try {
      if (!main.querySelector(".dict")) main.innerHTML = loadingPage();
      const index = await loader.index();
      if (mine !== token) return;
      const d = index.dictionaries.find((x) => x.id === r.dict);
      picker.setIndex(index);
      picker.setCurrent(d?.id ?? null);
      dataset.set(null);
      const mount = leavePage();
      if (!d) {
        title("Not found");
        shown = null;
        main.innerHTML = notFoundPage();
        focusHeading();
        return;
      }
      shown = d.id;
      document.documentElement.dataset.dict = d.id;
      shownShort = shortName(d);
      main.innerHTML = dictPage(d);
      title(...heading, shownShort);
      focusHeading();
      await load(d.id, mount);
    } catch {
      if (mine === token) fail("this dictionary");
    }
  }

  function render(r: Route, why: Cause): void {
    const sameView =
      current.kind === r.kind &&
      (r.kind === "word" || r.kind === "dict") &&
      JSON.stringify(current) === JSON.stringify(r);
    current = r;
    cause = sameView ? "pop" : why;
    const sel = parseSelection(location.search);
    if (!sameSelection(sel, activeSet.get())) activeSet.set(sel);
    const mine = ++token;
    routeStore.set(r);
    picker.close();
    if (r.kind === "index" || r.kind === "notfound" || r.dict !== shown) {
      window.scrollTo(0, 0);
    }
    if (r.kind === "index") void showIndex(mine);
    else if (r.kind === "notfound") {
      title("Not found");
      shown = null;
      leavePage();
      dataset.set(null);
      picker.setCurrent(null);
      main.innerHTML = notFoundPage();
      focusHeading();
    } else void showDict(r, mine);
  }

  const router = startRouter(render);
}
