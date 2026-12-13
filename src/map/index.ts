import {
  type Grid,
  type View,
  BANDS,
  baseScale,
  buildGrid,
  clampView,
  homeView,
  idsInRect,
  nearest,
  ringRadii,
  ruleRadii,
  toData,
  toScreen,
} from "./geometry";
import { attachInput } from "./input";
import { NEIGHBOURHOOD_CAP, neighbourhood, rankOf } from "./neighbourhood";
import { type Palette, type Renderer, type Rgb, createRenderer } from "./gl";
import { Collider, labelBudget } from "./labels";

export interface MapData {
  n: number;
  xy: Uint16Array;
  order: Uint32Array;
  band: Uint8Array;
  flags: Uint8Array;
  outOff: Uint32Array;
  outAdj: Uint32Array;
  inOff: Uint32Array;
  inAdj: Uint32Array;
  word(id: number): string;
}
export { NEIGHBOURHOOD_CAP };

export interface MapOptions {
  hideFunctionWords?: boolean;
}
export interface MapView {
  select(id: number | null): void;
  focus(id: number): void;
  setOptions(o: MapOptions): void;
  onPick(cb: (id: number | null) => void): void;
  resize(): void;
  destroy(): void;
}

const CAPTIONS = ["CORE", "KERNEL", "USED", "NEVER USED", "UNREACHABLE"];
const CAPTION_ANGLE = [0.42, 0.3, 0.18, 0.06, 0.52];
const FUNCTION_WORD = 8;
const U16 = 65535;
const GRID_LIMIT = 15000;
const WALK_LIMIT = 100000;
const FALLBACK = {
  paper: "#f4efe6",
  ink: "#1b1a17",
  soft: "#625c51",
  rule: "#c9c1b1",
  accent: "#b3301b",
  serif: '"Source Serif 4", Georgia, serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
};

interface Theme {
  css: typeof FALLBACK;
  palette: Palette;
}

export function createMap(
  container: HTMLElement,
  data: MapData,
  opts: MapOptions = {},
): MapView {
  const { n } = data;
  let options: MapOptions = { ...opts };
  let view: View = homeView();
  let selected = -1;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let raf = 0;
  let anim = 0;
  let destroyed = false;
  let rank: Uint32Array | undefined;
  let pick: (id: number | null) => void = () => {};
  const grid: Grid = buildGrid(data.xy, n);
  const rules = ruleRadii(ringRadii(data.xy, data.band));
  const words = new Map<number, string>();
  const wordOf = (id: number) => {
    let w = words.get(id);
    if (w === undefined) words.set(id, (w = data.word(id)));
    return w;
  };

  if (getComputedStyle(container).position === "static")
    container.style.position = "relative";
  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute(
    "aria-label",
    `Map of the dictionary: ${n.toLocaleString("en-US")} words in rings from the core outward`,
  );
  canvas.tabIndex = 0;
  canvas.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;touch-action:none;outline-offset:-2px";
  const overlay = document.createElement("canvas");
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  container.append(canvas, overlay);
  const ctx = overlay.getContext("2d")!;
  const probe = document.createElement("canvas").getContext("2d")!;

  const toRgb = (c: string): Rgb => {
    probe.fillStyle = "#000";
    probe.fillStyle = c;
    const hex = probe.fillStyle;
    if (hex.startsWith("#")) {
      return [1, 3, 5].map(
        (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
      ) as Rgb;
    }
    const m = hex.match(/[\d.]+/g)!.map(Number);
    return [m[0]! / 255, m[1]! / 255, m[2]! / 255];
  };
  const readTheme = (): Theme => {
    const s = getComputedStyle(container);
    const v = (name: string, fb: string) =>
      s.getPropertyValue(name).trim() || fb;
    const css = {
      paper: v("--paper", FALLBACK.paper),
      ink: v("--ink", FALLBACK.ink),
      soft: v("--ink-soft", FALLBACK.soft),
      rule: v("--rule", FALLBACK.rule),
      accent: v("--accent", FALLBACK.accent),
      serif: v("--serif", FALLBACK.serif),
      mono: v("--mono", FALLBACK.mono),
    };
    const bands = Array.from({ length: BANDS }, (_, b) =>
      toRgb(v(`--grey-${b}`, css.ink)),
    );
    return {
      css,
      palette: { paper: toRgb(css.paper), accent: toRgb(css.accent), bands },
    };
  };
  let theme = readTheme();

  let renderer: Renderer;
  const neighbours = (id: number): number[] | null => {
    if (id < 0) return null;
    rank ??= rankOf(data.order);
    return neighbourhood(data, rank, id);
  };
  const build = () => {
    renderer = createRenderer(canvas, data);
    renderer.setNeighbourhood(selected, neighbours(selected));
  };

  const schedule = () => {
    if (!raf && !destroyed) raf = requestAnimationFrame(frame);
  };

  function frame() {
    raf = 0;
    if (destroyed || !width || !height) return;
    const k = baseScale(width, height) * view.z;
    renderer.draw({
      x: view.x,
      y: view.y,
      k,
      width,
      height,
      dpr,
      hideFunction: !!options.hideFunctionWords,
      palette: theme.palette,
    });
    drawOverlay(k);
  }

  const sx = (id: number, k: number) =>
    (data.xy[2 * id]! / U16 - view.x) * k + width / 2;
  const sy = (id: number, k: number) =>
    (data.xy[2 * id + 1]! / U16 - view.y) * k + height / 2;

  function drawOverlay(k: number) {
    const { css } = theme;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const compact = width < 600;
    const collider = new Collider(width, height);
    const [cx, cy] = toScreen(view, width, height, 0.5, 0.5);

    ctx.lineWidth = 1;
    ctx.strokeStyle = css.rule;
    for (const { r } of rules) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * k, 0, 2 * Math.PI);
      ctx.stroke();
    }

    ctx.font = `500 ${compact ? 9 : 10.5}px ${css.mono}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = css.soft;
    for (const { band, r } of rules) {
      const text = CAPTIONS[band]!;
      const a = -Math.PI * CAPTION_ANGLE[band]!;
      const w = ctx.measureText(text).width;
      const px = cx + r * k * Math.cos(a);
      const py = cy + r * k * Math.sin(a);
      const right = px + 6 + w < width - 4;
      const left = Math.max(
        4,
        Math.min(width - 4 - w, right ? px + 6 : px - 6 - w),
      );
      if (collider.place({ x: left + w / 2, y: py, w, h: 12 })) {
        ctx.textAlign = "left";
        ctx.fillText(text, left, py);
      }
    }

    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.strokeStyle = css.paper;
    const size = compact ? 11.5 : 13;
    const fontPlain = `${size}px ${css.serif}`;
    let shown = 0;
    let visible = 0;
    const budget = labelBudget(width, height, view.z);
    const label = (id: number, font: string, fill: string, lift: number) => {
      const text = wordOf(id);
      ctx.font = font;
      const w = ctx.measureText(text).width;
      const x0 = sx(id, k);
      const x = lift
        ? Math.max(w / 2 + 4, Math.min(width - w / 2 - 4, x0))
        : x0;
      const y = sy(id, k) - lift;
      if (lift === 0 && !collider.place({ x, y, w, h: size * 1.2 }))
        return false;
      ctx.lineWidth = 3;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = fill;
      ctx.fillText(text, x, y);
      return true;
    };
    if (selected >= 0) {
      const w = wordOf(selected).length * size * 0.55;
      collider.add({
        x: sx(selected, k),
        y: sy(selected, k) - 18,
        w,
        h: size * 1.5,
      });
    }
    const consider = (id: number): boolean => {
      if (wordOf(id).length < 3) return false;
      visible++;
      if (id !== selected && label(id, fontPlain, css.ink, 0)) shown++;
      return shown >= budget || visible >= 1500;
    };
    const onScreen = (id: number) => {
      const x = sx(id, k);
      const y = sy(id, k);
      return x >= -20 && y >= -10 && x <= width + 20 && y <= height + 10;
    };
    const [u0, v0] = toData(view, width, height, -20, -10);
    const [u1, v1] = toData(view, width, height, width + 20, height + 10);
    const cells = idsInRect(grid, u0, v0, u1, v1, GRID_LIMIT);
    if (cells) {
      rank ??= rankOf(data.order);
      const keys = new Uint32Array(cells.length);
      let c = 0;
      for (const id of cells) {
        if (!(data.flags[id]! & FUNCTION_WORD) && onScreen(id)) {
          keys[c++] = rank[id]!;
        }
      }
      for (const key of keys.subarray(0, c).sort()) {
        if (consider(data.order[key]!)) break;
      }
    } else {
      const walk = Math.min(n, WALK_LIMIT);
      for (let i = 0; i < walk; i++) {
        const id = data.order[i]!;
        if (data.flags[id]! & FUNCTION_WORD || !onScreen(id)) continue;
        if (consider(id)) break;
      }
    }
    if (selected >= 0)
      label(
        selected,
        `italic 600 ${compact ? 15 : 17}px ${css.serif}`,
        css.accent,
        18,
      );
  }

  function resize() {
    if (destroyed) return;
    const w = container.clientWidth;
    const h = container.clientHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!w || !h) return;
    width = w;
    height = h;
    overlay.width = Math.round(w * dpr);
    overlay.height = Math.round(h * dpr);
    theme = readTheme();
    schedule();
  }

  const setView = (v: View) => {
    view = clampView(v);
    schedule();
  };
  const stopAnim = () => {
    cancelAnimationFrame(anim);
    anim = 0;
  };

  function focus(id: number) {
    if (destroyed || !(id >= 0 && id < n) || !width) return;
    stopAnim();
    const from = view;
    const to = clampView({
      x: data.xy[2 * id]! / U16,
      y: data.xy[2 * id + 1]! / U16,
      z: Math.max(from.z, 5),
    });
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = reduce ? 1 : Math.min(1, (now - t0) / 550);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      setView({
        x: from.x + (to.x - from.x) * e,
        y: from.y + (to.y - from.y) * e,
        z: from.z * (to.z / from.z) ** e,
      });
      anim = t < 1 ? requestAnimationFrame(step) : 0;
    };
    anim = requestAnimationFrame(step);
  }

  function select(id: number | null) {
    if (destroyed) return;
    selected = id !== null && id >= 0 && id < n ? id : -1;
    renderer.setNeighbourhood(selected, neighbours(selected));
    schedule();
  }

  const hit = (x: number, y: number, touch: boolean) => {
    const [ux, uy] = toData(view, width, height, x, y);
    return nearest(
      grid,
      ux,
      uy,
      (touch ? 14 : 7) / (baseScale(width, height) * view.z),
    );
  };
  attachInput({
    canvas,
    size: () => [width, height],
    view: () => view,
    setView,
    stopAnim,
    hit,
    tap: (id) => pick(id),
    escape: () => {
      select(null);
      pick(null);
    },
  });
  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => {
    if (destroyed) return;
    build();
    schedule();
  });

  let ro: ResizeObserver | undefined;
  let mo: MutationObserver | undefined;
  let dprQuery: MediaQueryList | undefined;
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  const onDpr = () => {
    resize();
    watchDpr();
  };
  const watchDpr = () => {
    dprQuery?.removeEventListener("change", onDpr);
    dprQuery = window.matchMedia(
      `(resolution: ${window.devicePixelRatio}dppx)`,
    );
    dprQuery.addEventListener("change", onDpr, { once: true });
  };
  const teardown = () => {
    destroyed = true;
    cancelAnimationFrame(anim);
    cancelAnimationFrame(raf);
    ro?.disconnect();
    mo?.disconnect();
    scheme.removeEventListener("change", resize);
    dprQuery?.removeEventListener("change", onDpr);
    canvas.remove();
    overlay.remove();
  };

  try {
    build();
    ro = new ResizeObserver(resize);
    ro.observe(container);
    mo = new MutationObserver(resize);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    scheme.addEventListener("change", resize);
    watchDpr();
    void document.fonts?.ready.then(schedule);
    resize();
  } catch (e) {
    teardown();
    throw e;
  }

  return {
    select,
    focus,
    setOptions(o) {
      if (destroyed) return;
      options = { ...options, ...o };
      schedule();
    },
    onPick(cb) {
      pick = cb;
    },
    resize,
    destroy() {
      if (destroyed) return;
      renderer.destroy();
      teardown();
    },
  };
}
