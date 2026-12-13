import type { DictSummary, Index } from "./data";
import { esc, fmt } from "./html";
import { routePath } from "./router";
import {
  displayName,
  groupDicts,
  type Language,
  langTag,
  nameLang,
  OTHER,
  shortName,
} from "./registry";

const SHEET = "(max-width: 600px)";

const HAN = /^[㐀-鿿豈-﫿]+$/;

const withLang = (text: string, lang: string): string =>
  `<span${lang ? ` lang="${lang}"` : ""}>${esc(text)}</span>`;

export const nameHtml = (text: string, lang: string): string =>
  text
    .split(/([㐀-鿿豈-﫿]+)/)
    .filter((part) => part !== "")
    .map((part) =>
      HAN.test(part) ? withLang(part, "zh-Hant") : withLang(part, lang),
    )
    .join("");

function heading(l: Language): string {
  if (l === OTHER) return esc(l.native);
  const native = `<span lang="${langTag(l)}">${esc(l.native)}</span>`;
  return l.native === l.english
    ? native
    : `${native}<span class="pen"> · ${esc(l.english)}</span>`;
}

function entry(
  d: DictSummary,
  version: string,
  current: boolean,
  thumb: (version: string, id: string) => string,
): string {
  const img = `<img data-src="${esc(thumb(version, d.id))}" alt="" width="48" height="48" loading="lazy" decoding="async">`;
  const name = nameHtml(displayName(d), nameLang(d.id));
  return `<li><a href="${routePath({ kind: "dict", dict: d.id })}" data-id="${esc(d.id)}"${current ? ' aria-current="page"' : ""}>${img}<span class="pname">${name}</span><span class="pcount"><span class="num">${fmt(d.nodes)}</span> words</span></a></li>`;
}

export function panelHtml(
  index: Index,
  current: string | null,
  thumb: (version: string, id: string) => string,
): string {
  const groups = groupDicts(index.dictionaries)
    .map((g, i) => {
      const items = g.dicts
        .map((d) => entry(d, index.version, d.id === current, thumb))
        .join("");
      return `<li><p class="pgroup" id="pg-${i}">${heading(g.language)}</p><ul aria-labelledby="pg-${i}">${items}</ul></li>`;
    })
    .join("");
  return `<ul class="pgroups">${groups}</ul><a class="pall" href="/"${current === null ? ' aria-current="page"' : ""}>All dictionaries</a>`;
}

export interface Picker {
  setIndex(index: Index): void;
  setCurrent(id: string | null): void;
  fail(): void;
  close(): void;
}

export function mountPicker(
  root: HTMLElement,
  thumb: (version: string, id: string) => string,
): Picker {
  const button = root.querySelector<HTMLButtonElement>("button")!;
  const label = button.querySelector<HTMLElement>(".plabel")!;
  const panel = root.querySelector<HTMLElement>("[data-panel]")!;
  let index: Index | null = null;
  let current: string | null = null;
  let loaded = false;
  let locked: string | null = null;

  const open = () => {
    if (index === null) return;
    if (!loaded) {
      loaded = true;
      for (const img of panel.querySelectorAll("img")) {
        img.src = img.dataset.src!;
        img.addEventListener("error", () => (img.style.visibility = "hidden"));
      }
    }
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    if (locked === null && matchMedia(SHEET).matches) {
      locked = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
    }
  };

  const close = () => {
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (locked !== null) {
      document.documentElement.style.overflow = locked;
      locked = null;
    }
  };

  const render = () => {
    if (index === null) return;
    panel.innerHTML = panelHtml(index, current, thumb);
    loaded = false;
    if (!panel.hidden) open();
  };

  const paint = () => {
    const d = index?.dictionaries.find((x) => x.id === current);
    label.innerHTML = d
      ? nameHtml(shortName(d), nameLang(d.id))
      : "Dictionaries";
  };

  button.addEventListener("click", () => (panel.hidden ? open() : close()));
  panel.addEventListener("click", (e) => {
    const link = (e.target as Element).closest("a");
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const here = link.hasAttribute("aria-current");
    close();
    if (here && e.detail === 0) button.focus();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || panel.hidden) return;
    close();
    button.focus();
  });
  root.addEventListener("focusout", (e) => {
    const to = e.relatedTarget as Node | null;
    if (to && !root.contains(to)) close();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!panel.hidden && !root.contains(e.target as Node)) close();
  });

  return {
    setIndex(next) {
      if (next === index) return;
      index = next;
      button.disabled = false;
      button.removeAttribute("title");
      render();
      paint();
    },
    setCurrent(id) {
      if (id === current) return;
      current = id;
      render();
      paint();
    },
    fail() {
      button.disabled = true;
      button.title = "Could not load the dictionaries";
    },
    close,
  };
}
