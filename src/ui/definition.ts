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

/** A list of numbered senses; those past `SHOWN_SENSES` fold behind a button. */
export function definitionList(
  senses: DefSense[],
  dict: string,
  words: Words,
): HTMLElement | null {
  if (senses.length === 0) return null;
  const box = document.createElement("div");
  box.className = "ws-def";
  const ol = document.createElement("ol");
  ol.setAttribute("role", "list");
  ol.className = senses.length === 1 ? "ws-def-one" : "";
  const items = senses.map((s, i) =>
    sense(s, dict, words, i === 0 || senses[i - 1]!.pos !== s.pos),
  );
  const folded = items.slice(SHOWN_SENSES);
  for (const li of folded) li.hidden = true;
  ol.append(...items);
  box.append(ol);
  if (folded.length === 0) return box;

  ol.id = `ws-def-${uid++}`;
  const more = document.createElement("button");
  more.type = "button";
  more.className = "ws-more ws-def-more";
  more.setAttribute("aria-controls", ol.id);
  more.setAttribute("aria-expanded", "false");
  const label = (open: boolean) =>
    open ? "Show fewer senses" : `Show all ${senses.length} senses`;
  more.textContent = label(false);
  more.addEventListener("click", () => {
    const open = more.getAttribute("aria-expanded") !== "true";
    for (const li of folded) li.hidden = !open;
    more.setAttribute("aria-expanded", String(open));
    more.textContent = label(open);
  });
  box.append(more);
  return box;
}
