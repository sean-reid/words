import { shortestPath } from "../graph/path";
import { type Dataset, langOf, link } from "./context";
import { attachSearch } from "./search";

export interface PathContext {
  data: Dataset;
  onPath?(ids: number[] | null): void;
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

  const skip = document.createElement("input");
  skip.type = "checkbox";
  const toggle = document.createElement("label");
  toggle.className = "ws-toggle";
  toggle.append(skip, " Skip function words");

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
      skipFunctionWords: skip.checked ? data.metrics : undefined,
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
  skip.addEventListener("change", run);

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
      a.input.removeEventListener("input", editFrom);
      b.input.removeEventListener("input", editTo);
      skip.removeEventListener("change", run);
      el.replaceChildren();
    },
  };
}
