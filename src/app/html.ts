const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

export const esc = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ESCAPES[c]!);

export const fmt = (n: number): string => n.toLocaleString("en-US");

export const num = (n: number): string => `<span class="num">${fmt(n)}</span>`;

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${num(n)} ${n === 1 ? one : many}`;
