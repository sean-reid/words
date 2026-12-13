import type { Words } from "../data/format";
import { spellings } from "../data/lookup";

export interface SearchContext {
  words: Words;
  /** Language of the words, when it differs from the interface. */
  lang?: string;
  onPick(id: number, word: string): void;
}

const LIMIT = 8;
let serial = 0;

export function suggest(words: Words, text: string): number[] {
  const q = text.trim();
  if (!q) return [];
  const forms = spellings(q);
  const seen = new Set<number>();
  for (const f of forms) {
    const exact = words.find(f);
    if (exact >= 0) seen.add(exact);
  }
  for (const f of forms) {
    for (const id of words.prefix(f, LIMIT)) seen.add(id);
    if (seen.size >= LIMIT) break;
  }
  return [...seen].slice(0, LIMIT);
}

export function attachSearch(
  input: HTMLInputElement,
  ctx: SearchContext,
): () => void {
  const id = `ws-list-${++serial}`;
  const list = document.createElement("ul");
  list.id = id;
  list.className = "ws-suggest";
  list.setAttribute("role", "listbox");
  list.setAttribute(
    "aria-label",
    input.getAttribute("aria-label") ??
      input.labels?.[0]?.textContent ??
      "Suggestions",
  );
  list.hidden = true;
  input.after(list);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", id);
  input.setAttribute("aria-expanded", "false");
  input.autocomplete = "off";

  let ids: number[] = [];
  let active = -1;

  const optionId = (i: number) => `${id}-${i}`;
  const setActive = (i: number) => {
    active = i;
    list.querySelectorAll("[role=option]").forEach((el, k) => {
      el.setAttribute("aria-selected", String(k === i));
    });
    if (i >= 0) input.setAttribute("aria-activedescendant", optionId(i));
    else input.removeAttribute("aria-activedescendant");
  };
  const close = () => {
    list.hidden = true;
    list.replaceChildren();
    ids = [];
    input.setAttribute("aria-expanded", "false");
    setActive(-1);
  };
  const pick = (wordId: number) => {
    const word = ctx.words.word(wordId);
    input.value = word;
    close();
    ctx.onPick(wordId, word);
  };
  const open = () => {
    ids = suggest(ctx.words, input.value);
    list.replaceChildren(
      ...ids.map((w, i) => {
        const li = document.createElement("li");
        li.id = optionId(i);
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", "false");
        li.textContent = ctx.words.word(w);
        if (ctx.lang) li.lang = ctx.lang;
        li.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          pick(w);
        });
        return li;
      }),
    );
    list.style.left = `${input.offsetLeft}px`;
    list.style.top = `${input.offsetTop + input.offsetHeight}px`;
    list.style.minWidth = `${input.offsetWidth}px`;
    list.hidden = ids.length === 0;
    input.setAttribute("aria-expanded", String(ids.length > 0));
    setActive(-1);
  };

  const onInput = (e: Event) => {
    if (!(e as InputEvent).isComposing) open();
  };
  const onCompositionEnd = () => open();
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    const isOpen = !list.hidden;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!isOpen) open();
      if (ids.length === 0) return;
      e.preventDefault();
      if (e.key === "ArrowDown") setActive((active + 1) % ids.length);
      else setActive(active <= 0 ? ids.length - 1 : active - 1);
    } else if (e.key === "Enter") {
      const target =
        active >= 0 ? ids[active] : suggest(ctx.words, input.value)[0];
      if (target !== undefined) {
        e.preventDefault();
        pick(target);
      }
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      close();
    }
  };
  const onBlur = () => close();

  input.addEventListener("input", onInput);
  input.addEventListener("compositionend", onCompositionEnd);
  input.addEventListener("keydown", onKey);
  input.addEventListener("blur", onBlur);
  return () => {
    input.removeEventListener("input", onInput);
    input.removeEventListener("compositionend", onCompositionEnd);
    input.removeEventListener("keydown", onKey);
    input.removeEventListener("blur", onBlur);
    for (const a of [
      "role",
      "aria-controls",
      "aria-expanded",
      "aria-autocomplete",
      "aria-activedescendant",
    ]) {
      input.removeAttribute(a);
    }
    list.remove();
  };
}
