import { BANDS } from "./geometry";
import { NEIGHBOURHOOD_CAP } from "./neighbourhood";

export type Rgb = [number, number, number];

export interface Palette {
  paper: Rgb;
  accent: Rgb;
  bands: Rgb[];
}

export interface Highlight {
  bands: number;
  flags: number;
  accent?: boolean;
  /** One byte per word; nonzero words are in the set. */
  marks?: Uint8Array;
}

export interface Frame {
  x: number;
  y: number;
  k: number;
  width: number;
  height: number;
  dpr: number;
  hideFunction: boolean;
  highlight: Highlight | null;
  palette: Palette;
}

const FIELD_VS = `#version 300 es
in uvec2 a_xy;
in uint a_band;
in uint a_flags;
in uint a_mark;
uniform vec2 u_centre;
uniform vec2 u_scale;
uniform float u_size;
uniform float u_hide;
uniform int u_bands;
uniform uint u_flags;
uniform float u_on;
uniform float u_marked;
uniform float u_accent;
uniform vec3 u_ink;
uniform float u_alpha[${BANDS}];
uniform vec3 u_col[${BANDS}];
out vec4 v_col;
out float v_sz;
void main() {
  vec2 p = vec2(a_xy) / 65535.0;
  gl_Position = vec4((p - u_centre) * u_scale, 0.0, 1.0);
  float sz = max(u_size, 1.0);
  float a = u_alpha[a_band] * (u_size * u_size) / (sz * sz);
  bool hidden = u_hide > 0.5 && (a_flags & 8u) != 0u;
  if (hidden) a *= 0.2;
  vec3 col = u_col[a_band];
  if (u_on > 0.5) {
    bool in_set = ((u_bands >> int(a_band)) & 1) == 1 || (a_flags & u_flags) != 0u || (u_marked > 0.5 && a_mark != 0u);
    in_set = in_set && !hidden;
    a = in_set ? min(1.0, a * 1.8 + 0.25) : a * 0.07;
    if (in_set) {
      sz *= 1.35;
      if (u_accent > 0.5) { col = u_ink; a = 1.0; }
    }
  }
  v_col = vec4(col, a);
  v_sz = sz;
  gl_PointSize = sz;
}`;

const FLAT_VS = `#version 300 es
in vec2 a_pos;
uniform vec2 u_centre;
uniform vec2 u_scale;
uniform float u_size;
out float v_sz;
void main() {
  gl_Position = vec4((a_pos - u_centre) * u_scale, 0.0, 1.0);
  v_sz = u_size;
  gl_PointSize = u_size;
}`;

const FIELD_FS = `#version 300 es
precision mediump float;
in vec4 v_col;
in float v_sz;
out vec4 o;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float edge = clamp((0.5 - d) * v_sz, 0.0, 1.0);
  o = vec4(v_col.rgb, v_col.a * edge);
}`;

const FLAT_FS = `#version 300 es
precision mediump float;
in float v_sz;
uniform vec4 u_color;
uniform float u_shape;
out vec4 o;
void main() {
  float edge = 1.0;
  if (u_shape > 0.5) {
    float d = length(gl_PointCoord - 0.5);
    edge = clamp((0.5 - d) * v_sz, 0.0, 1.0);
    if (u_shape > 1.5) edge = min(edge, clamp((d - 0.5 + 1.6 / v_sz) * v_sz, 0.0, 1.0));
  }
  o = vec4(u_color.rgb, u_color.a * edge);
}`;

function program(
  gl: WebGL2RenderingContext,
  vs: string,
  fs: string,
): WebGLProgram {
  const p = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(p) ?? "link");
  return p;
}

export interface FieldData {
  n: number;
  xy: Uint16Array;
  band: Uint8Array;
  flags: Uint8Array;
}

export interface Renderer {
  setMarks(marks: Uint8Array | null): void;
  setNeighbourhood(sel: number, nbs: number[] | null): void;
  draw(f: Frame): void;
  destroy(): void;
}

export function createRenderer(
  canvas: HTMLCanvasElement,
  data: FieldData,
): Renderer {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    powerPreference: "high-performance",
  });
  if (!gl) throw new Error("WebGL2 is not available");
  const field = program(gl, FIELD_VS, FIELD_FS);
  const flat = program(gl, FLAT_VS, FLAT_FS);
  const loc = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);

  const buffer = (src: ArrayBufferView) => {
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, src, gl.STATIC_DRAW);
    return b;
  };
  const fieldVao = gl.createVertexArray()!;
  gl.bindVertexArray(fieldVao);
  const fieldBufs = [
    [data.xy, "a_xy", 2, gl.UNSIGNED_SHORT],
    [data.band, "a_band", 1, gl.UNSIGNED_BYTE],
    [data.flags, "a_flags", 1, gl.UNSIGNED_BYTE],
    [new Uint8Array(data.n), "a_mark", 1, gl.UNSIGNED_BYTE],
  ] as const;
  const owned: WebGLBuffer[] = [];
  for (const [arr, name, size, type] of fieldBufs) {
    owned.push(buffer(arr));
    const at = gl.getAttribLocation(field, name);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribIPointer(at, size, type, 0, 0);
  }

  const markBuf = owned[3]!;
  let marked = false;
  const setMarks: Renderer["setMarks"] = (marks) => {
    marked = marks !== null;
    if (!marks) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, markBuf);
    gl.bufferData(gl.ARRAY_BUFFER, marks, gl.DYNAMIC_DRAW);
  };

  const flatVao = gl.createVertexArray()!;
  const flatBuf = gl.createBuffer()!;
  gl.bindVertexArray(flatVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, flatBuf);
  const posAt = gl.getAttribLocation(flat, "a_pos");
  gl.enableVertexAttribArray(posAt);
  gl.vertexAttribPointer(posAt, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  // Flat buffer layout: the selected node, then its neighbours, then line endpoints.
  const scratch = new Float32Array(2 * (1 + 3 * NEIGHBOURHOOD_CAP));
  gl.bindBuffer(gl.ARRAY_BUFFER, flatBuf);
  gl.bufferData(gl.ARRAY_BUFFER, scratch.byteLength, gl.DYNAMIC_DRAW);
  let selected = false;
  let nbCount = 0;
  const setNeighbourhood: Renderer["setNeighbourhood"] = (sel, nbs) => {
    selected = sel >= 0;
    nbCount = 0;
    if (!selected) return;
    const list = nbs ?? [];
    nbCount = Math.min(list.length, NEIGHBOURHOOD_CAP);
    const put = (slot: number, id: number) => {
      scratch[2 * slot] = data.xy[2 * id]! / 65535;
      scratch[2 * slot + 1] = data.xy[2 * id + 1]! / 65535;
    };
    put(0, sel);
    for (let i = 0; i < nbCount; i++) {
      const id = list[i]!;
      put(1 + i, id);
      put(1 + nbCount + 2 * i, sel);
      put(2 + nbCount + 2 * i, id);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, flatBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, scratch, 0, 2 * (1 + 3 * nbCount));
  };

  const FIELD_ALPHA = [0.9, 0.75, 0.6, 0.4, 0.6];
  const draw: Renderer["draw"] = (f) => {
    const pw = Math.round(f.width * f.dpr);
    const ph = Math.round(f.height * f.dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    gl.viewport(0, 0, pw, ph);
    const [pr, pg, pb] = f.palette.paper;
    gl.clearColor(pr, pg, pb, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const centre: [number, number] = [f.x, f.y];
    const scale: [number, number] = [
      (2 * f.k) / f.width,
      (-2 * f.k) / f.height,
    ];
    const z = f.k / (Math.min(f.width, f.height) * 0.92);
    const fit = Math.min(1, f.k / z / 800);
    const sparse = (90000 / Math.max(1, data.n)) ** 0.25;
    const dense =
      Math.min(3, (90000 / Math.max(1, data.n)) ** 0.45) *
      Math.max(0.65, fit ** 1.2);
    const size =
      (0.7 + 0.6 * fit) *
      (1 + 0.55 * Math.log2(z)) *
      Math.min(4, Math.max(1, sparse)) *
      f.dpr;

    gl.useProgram(field);
    gl.uniform2fv(loc(field, "u_centre"), centre);
    gl.uniform2fv(loc(field, "u_scale"), scale);
    gl.uniform1f(loc(field, "u_size"), size);
    gl.uniform1f(loc(field, "u_hide"), f.hideFunction ? 1 : 0);
    gl.uniform1f(loc(field, "u_on"), f.highlight ? 1 : 0);
    gl.uniform1f(loc(field, "u_marked"), marked ? 1 : 0);
    gl.uniform1f(loc(field, "u_accent"), f.highlight?.accent ? 1 : 0);
    gl.uniform3fv(loc(field, "u_ink"), f.palette.accent);
    gl.uniform1i(loc(field, "u_bands"), f.highlight?.bands ?? 0);
    gl.uniform1ui(loc(field, "u_flags"), f.highlight?.flags ?? 0);
    gl.uniform1fv(
      loc(field, "u_alpha"),
      FIELD_ALPHA.map((a) => Math.min(1, a * 0.7 * dense)),
    );
    gl.uniform3fv(loc(field, "u_col"), f.palette.bands.flat());
    gl.bindVertexArray(fieldVao);
    gl.drawArrays(gl.POINTS, 0, data.n);

    if (selected) {
      gl.useProgram(flat);
      gl.uniform2fv(loc(flat, "u_centre"), centre);
      gl.uniform2fv(loc(flat, "u_scale"), scale);
      gl.bindVertexArray(flatVao);
      const [ar, ag, ab] = f.palette.accent;
      const lineA = Math.min(0.5, Math.max(0.1, 2.5 / Math.sqrt(nbCount)));
      if (nbCount > 0) {
        gl.uniform1f(loc(flat, "u_shape"), 0);
        gl.uniform1f(loc(flat, "u_size"), 1);
        gl.uniform4f(loc(flat, "u_color"), ar, ag, ab, lineA);
        gl.drawArrays(gl.LINES, 1 + nbCount, 2 * nbCount);
        gl.uniform1f(loc(flat, "u_shape"), 1);
        gl.uniform1f(loc(flat, "u_size"), 3.4 * f.dpr);
        gl.uniform4f(loc(flat, "u_color"), ar, ag, ab, 0.9);
        gl.drawArrays(gl.POINTS, 1, nbCount);
      }
      gl.uniform4f(loc(flat, "u_color"), ar, ag, ab, 0.9);
      gl.uniform1f(loc(flat, "u_shape"), 2);
      gl.uniform1f(loc(flat, "u_size"), 12 * f.dpr);
      gl.drawArrays(gl.POINTS, 0, 1);
    }
  };

  return {
    setMarks,
    setNeighbourhood,
    draw,
    destroy() {
      gl.deleteProgram(field);
      gl.deleteProgram(flat);
      gl.deleteVertexArray(fieldVao);
      gl.deleteVertexArray(flatVao);
      gl.deleteBuffer(flatBuf);
      for (const b of owned) gl.deleteBuffer(b);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
