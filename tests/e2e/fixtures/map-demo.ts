import {
  decodeGraph,
  decodeLayout,
  decodeMetrics,
  decodeWords,
} from "../../../src/data/format";
import { type MapData, type MapView, createMap } from "../../../src/map";

declare global {
  interface Window {
    demo: {
      map: MapView;
      data: MapData;
      picks: (number | null)[];
      find(word: string): number;
      remount(patch?: Partial<MapData>): void;
      bench(
        frames: number,
        opts?: { wheel?: number; at?: [number, number] },
      ): Promise<{
        frames: number;
        avgMs: number;
        p95Ms: number;
        workMs: number;
      }>;
      timeSelect(id: number): Promise<{ selectMs: number; frameMs: number }>;
    };
  }
}

const params = new URLSearchParams(location.search);
const dir = `/__data/${params.get("d") ?? "mini"}`;
const get = async (f: string) => (await fetch(`${dir}/${f}`)).arrayBuffer();

const [w, g, l, m] = await Promise.all(
  ["words", "graph", "layout", "metrics"].map((f) => get(`${f}.bin`)),
);
const words = decodeWords(w!);
const graph = decodeGraph(g!);
const layout = decodeLayout(l!);
const metrics = decodeMetrics(m!);
const data: MapData = {
  n: words.n,
  xy: layout.xy,
  order: layout.order,
  band: metrics.band,
  flags: metrics.flags,
  outOff: graph.outOff,
  outAdj: graph.outAdj,
  inOff: graph.inOff,
  inAdj: graph.inAdj,
  word: (id) => words.word(id),
};

const container = document.getElementById("stage")!;
const picks: (number | null)[] = [];
const params2 = { hideFunctionWords: params.has("hide") };
const mount = (patch: Partial<MapData> = {}) => {
  const m = createMap(container, { ...data, ...patch }, params2);
  m.onPick((id) => picks.push(id));
  return m;
};
const canvas = () => container.querySelector("canvas")!;
const frame = () => new Promise((r) => requestAnimationFrame(r));
const sync = () => {
  const gl = canvas().getContext("webgl2")!;
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
};

// Pans through real pointer events and times each frame, with a 1px readback to include GPU work.
async function bench(
  frames: number,
  opts: { wheel?: number; at?: [number, number] } = {},
) {
  const el = canvas();
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const [fx, fy] = opts.at ?? [0.5, 0.5];
  const fire = (type: string, x: number, y: number) =>
    el.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        pointerType: "mouse",
        clientX: x,
        clientY: y,
        bubbles: true,
      }),
    );
  el.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: opts.wheel ?? -600,
      clientX: rect.left + rect.width * fx,
      clientY: rect.top + rect.height * fy,
      cancelable: true,
    }),
  );
  fire("pointerdown", cx, cy);
  const gaps: number[] = [];
  const work: number[] = [];
  let last = performance.now();
  for (let i = 0; i < frames; i++) {
    const a = (i / 40) * Math.PI;
    fire("pointermove", cx + 140 * Math.sin(a), cy + 90 * Math.cos(a));
    await frame();
    const t = performance.now();
    sync();
    work.push(performance.now() - t);
    gaps.push(t - last);
    last = t;
  }
  fire("pointerup", cx, cy);
  gaps.shift();
  const sorted = [...gaps].sort((x, y) => x - y);
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  return {
    frames: gaps.length,
    avgMs: mean(gaps),
    p95Ms: sorted[Math.floor(sorted.length * 0.95)]!,
    workMs: mean(work),
  };
}

async function timeSelect(id: number) {
  await frame();
  const t0 = performance.now();
  window.demo.map.select(id);
  const selectMs = performance.now() - t0;
  await frame();
  sync();
  return { selectMs, frameMs: performance.now() - t0 - selectMs };
}

window.demo = {
  map: mount(),
  data,
  picks,
  find: (word) => words.find(word),
  remount(patch) {
    window.demo.map.destroy();
    window.demo.map = mount(patch);
  },
  bench,
  timeSelect,
};
const css = getComputedStyle(document.documentElement);
const serif = css.getPropertyValue("--serif");
await Promise.all(
  [
    `16px ${serif}`,
    `italic 600 16px ${serif}`,
    `500 16px ${css.getPropertyValue("--mono")}`,
  ].map((f) => document.fonts.load(f)),
);
await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
document.documentElement.dataset.ready = "1";
