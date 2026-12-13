import type { DefSense } from "../data/defs";
import type { Words } from "../data/format";
import { wordHref } from "./context";

/** Senses shown before the rest fold behind a button. */
export const SHOWN_SENSES = 5;

let uid = 0;

function sense(
  s: DefSense,
  dict: string,
  words: Words,
  showPos: boolean,
): HTMLLIElement {
  const li = document.createElement("li");
  if (showPos && s.pos) {
    const pos = document.createElement("i");
    pos.className = "ws-pos";
    pos.textContent = s.pos;
    li.append(pos, " ");
  }
  for (const part of s.parts) {
    if (typeof part === "string") {
      li.append(part);
      continue;
    }
    const a = document.createElement("a");
    a.href = wordHref(dict, words.word(part.id));
    a.textContent = part.text;
    li.append(a);
  }
  return li;
}

const STORE = "words.definition";

function folded(): boolean {
  try {
    return localStorage.getItem(STORE) === "closed";
  } catch {
    return false;
  }
}

function remember(closed: boolean): void {
  try {
    localStorage.setItem(STORE, closed ? "closed" : "open");
  } catch {
    /* private mode keeps the choice for this page only */
  }
}

/** A disclosure around a list of numbered senses; those past `SHOWN_SENSES` fold behind a button. */
export function definitionList(
  senses: DefSense[],
  dict: string,
  words: Words,
): HTMLElement | null {
  if (senses.length === 0) return null;
  const id = uid++;
  const box = document.createElement("div");
  box.className = "ws-def";
  const body = document.createElement("div");
  body.id = `ws-def-body-${id}`;
  const ol = document.createElement("ol");
  ol.setAttribute("role", "list");
  ol.className = senses.length === 1 ? "ws-def-one" : "";
  const items = senses.map((s, i) =>
    sense(s, dict, words, i === 0 || senses[i - 1]!.pos !== s.pos),
  );
  const rest = items.slice(SHOWN_SENSES);
  for (const li of rest) li.hidden = true;
  ol.append(...items);
  body.append(ol);
  if (rest.length > 0) {
    ol.id = `ws-def-${id}`;
    const more = document.createElement("button");
    more.type = "button";
    more.className = "ws-more ws-def-more";
    more.setAttribute("aria-controls", ol.id);
    const label = (open: boolean) =>
      open ? "Show fewer senses" : `Show all ${senses.length} senses`;
    more.textContent = label(false);
    let open = false;
    more.addEventListener("click", () => {
      open = !open;
      for (const li of rest) li.hidden = !open;
      more.textContent = label(open);
    });
    body.append(more);
  }

  const head = document.createElement("h2");
  head.className = "ws-def-head";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "ws-def-toggle";
  toggle.setAttribute("aria-controls", body.id);
  toggle.textContent = "Definition";
  const show = (closed: boolean) => {
    body.hidden = closed;
    toggle.setAttribute("aria-expanded", String(!closed));
  };
  show(folded());
  toggle.addEventListener("click", () => {
    const closed = !body.hidden;
    show(closed);
    remember(closed);
  });
  head.append(toggle);
  box.append(head, body);
  return box;
}
