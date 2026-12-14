import { shortestPath } from "../graph/path";
import { type Dataset, langOf, link } from "./context";
import { attachSearch } from "./search";

export interface PathContext {
  data: Dataset;
  onPath?(ids: number[] | null): void;
  /** The page-wide function words setting; without one the toggle keeps its own state. */
  functionWords?: {
    get(): boolean;
    set(include: boolean): void;
    subscribe(listener: (include: boolean) => void): () => void;
  };
}

export interface PathFinder {
  set(from: number, to: number): void;
  destroy(): void;
}

let serial = 0;

export function attachPath(el: HTMLElement, ctx: PathContext): PathFinder {
  const { data } = ctx;
  const uid = ++serial;
  let from = -1;
  let to = -1;
  const lang = langOf(data.dict);

  const field = (label: string, key: string) => {
    const wrap = document.createElement("div");
    wrap.className = "ws-field";
    const input = document.createElement("input");
    input.type = "search";
    input.id = `ws-path-${key}-${uid}`;
    input.className = "ws-input";
    if (lang) input.lang = lang;
    const lab = document.createElement("label");
    lab.htmlFor = input.id;
    lab.textContent = label;
    wrap.append(lab, input);
    return { wrap, input };
  };
  const a = field("From", "from");
  const b = field("To", "to");

  const include = document.createElement("input");
  include.type = "checkbox";
  include.checked = ctx.functionWords?.get() ?? false;
  const toggle = document.createElement("label");
  toggle.className = "ws-toggle";
  toggle.append(include, " Include function words");

  const result = document.createElement("p");
  result.className = "ws-result";
  result.setAttribute("role", "status");

  let shown = false;
  const clear = () => {
    if (!shown) return;
    shown = false;
    result.replaceChildren();
    result.classList.remove("ws-chain");
    ctx.onPath?.(null);
  };
  const run = () => {
    if (from < 0 || to < 0) return;
    const path = shortestPath(data.graph, from, to, {
      skipFunctionWords: include.checked ? undefined : data.metrics,
    });
    if (!path) {
      result.textContent = `No path from ${data.words.word(from)} to ${data.words.word(to)}.`;
    } else {
      const nodes: (Node | string)[] = [];
      path.forEach((v, i) => {
        if (i > 0) {
          const arrow = document.createElement("i");
          arrow.textContent = "→";
          nodes.push(" ", arrow, " ");
        }
        nodes.push(link(data.dict, data.words.word(v)));
      });
      result.replaceChildren(...nodes);
    }
    shown = true;
    result.classList.toggle("ws-chain", path !== null);
    ctx.onPath?.(path);
  };

  const offFrom = attachSearch(a.input, {
    words: data.words,
    lang,
    onPick: (id) => {
      from = id;
      run();
    },
  });
  const offTo = attachSearch(b.input, {
    words: data.words,
    lang,
    onPick: (id) => {
      to = id;
      run();
    },
  });
  const editFrom = () => {
    from = -1;
    clear();
  };
  const editTo = () => {
    to = -1;
    clear();
  };
  a.input.addEventListener("input", editFrom);
  b.input.addEventListener("input", editTo);
  const toggled = () => {
    ctx.functionWords?.set(include.checked);
    run();
  };
  include.addEventListener("change", toggled);
  const offSetting = ctx.functionWords?.subscribe((value) => {
    if (include.checked === value) return;
    include.checked = value;
    run();
  });

  el.classList.add("ws-path");
  el.replaceChildren(a.wrap, b.wrap, toggle, result);

  return {
    set(f, t) {
      from = f;
      to = t;
      a.input.value = data.words.word(f);
      b.input.value = data.words.word(t);
      run();
    },
    destroy() {
      offFrom();
      offTo();
      offSetting?.();
      a.input.removeEventListener("input", editFrom);
      b.input.removeEventListener("input", editTo);
      include.removeEventListener("change", toggled);
      el.replaceChildren();
    },
  };
}
