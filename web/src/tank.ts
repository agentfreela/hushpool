import { LEVELS } from "../../shared/model.ts";
import { h } from "./dom.ts";

const VERTEX = "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }";
const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float time;
uniform float level;
vec2 spot(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(41.3, 289.1)), dot(p, vec2(173.7, 97.9)))) * 24634.63);
}
float web(vec2 p, float t) {
  vec2 cell = floor(p);
  vec2 inside = fract(p);
  float near = 9.0;
  float next = 9.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 step = vec2(float(x), float(y));
      float d = length(step + 0.5 + 0.44 * sin(t + 6.283 * spot(cell + step)) - inside);
      if (d < near) { next = near; near = d; } else if (d < next) { next = d; }
    }
  }
  return next - near;
}
void main() {
  vec2 at = gl_FragCoord.xy / size.y;
  float swell = 0.005 * sin(at.x * 13.0 + time * 1.7) + 0.003 * sin(at.x * 29.0 - time * 2.4);
  float depth = level + swell - at.y;
  if (depth < 0.0) { gl_FragColor = vec4(0.0); return; }
  vec2 p = at * 7.5;
  p += 0.3 * vec2(sin(p.y * 1.2 + time * 0.5), cos(p.x * 1.1 - time * 0.4));
  float lines = 1.0 - smoothstep(0.0, 0.2, web(p, time * 0.8));
  float veil = 1.0 - smoothstep(0.0, 0.45, web(p * 0.6 + 7.0, time * 0.5));
  float reach = 1.0 - clamp(depth * 0.85, 0.0, 0.72);
  vec3 color = mix(vec3(0.30, 0.80, 0.81), vec3(0.03, 0.45, 0.56), clamp(depth * 1.15, 0.0, 1.0));
  color += (lines * 0.42 + veil * 0.16) * reach * vec3(0.75, 1.0, 0.95);
  color = mix(color, vec3(0.94, 1.0, 0.98), 0.9 * smoothstep(0.011, 0.002, depth));
  gl_FragColor = vec4(color, 1.0) * 0.9;
}`;

function water(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", { antialias: false });
  if (!gl) return undefined;
  const program = gl.createProgram()!;
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const [size, time, level] = [at("size"), at("time"), at("level")];
  return (seconds: number, height: number) => {
    const scale = Math.min(devicePixelRatio, 1.5);
    const [w, tall] = [Math.round(canvas.clientWidth * scale), Math.round(canvas.clientHeight * scale)];
    if (w === 0) return;
    if (canvas.width !== w || canvas.height !== tall) {
      canvas.width = w;
      canvas.height = tall;
      gl.viewport(0, 0, w, tall);
    }
    gl.uniform2f(size, w, tall);
    gl.uniform1f(time, seconds);
    gl.uniform1f(level, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

export type TankState = {
  open: boolean;
  level?: number;
  line?: string;
  mine?: { level: number; label: string };
};

export const heightOf = (level: number) => (level + 0.5) / LEVELS;

export function createTank(labels: string[], pick?: (level: number) => void) {
  const canvas = h("canvas", { class: "water", "aria-hidden": "true" });
  const line = h("div", { class: "line" }, h("span"));
  const mine = h("div", { class: "mine" }, h("span"));
  const shutter = h(
    "div",
    { class: "shutter", "aria-hidden": "true" },
    labels.map(() => h("i")),
    h("b", {}, "Sealed"),
  );
  const marks = labels.map((label, level) =>
    pick
      ? h("button", { type: "button", onclick: () => pick(level), title: `Set your highest price to ${label}` }, label)
      : h("span", {}, label),
  );
  const el = h(
    "div",
    { class: "tank" },
    h("div", { class: "marks" }, [...marks].reverse()),
    h("div", { class: "basin" }, canvas, line, shutter),
    mine,
  );

  const draw = water(canvas);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let height = 0;
  let target = 0;
  let last = 0;

  const frame = (now: number) => {
    if (!el.isConnected && last > 0) return;
    const step = Math.min(0.05, (now - last) / 1000);
    last = now;
    height = still ? target : height + (target - height) * (1 - Math.exp(-step * 2.2));
    if (target > 0 || height > 0.002) draw?.(still ? 3 : now / 1000, height);
    line.style.bottom = `${height * 100}%`;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  return {
    el,
    set(state: TankState) {
      el.classList.toggle("open", state.open);
      el.classList.toggle("priced", state.line !== undefined);
      target = state.open ? heightOf(state.level ?? -0.2) : 0;
      if (state.line !== undefined) line.firstElementChild!.textContent = state.line;
      line.classList.toggle("under", (state.level ?? 0) > 13);
      mine.hidden = !state.mine;
      if (state.mine) {
        mine.style.bottom = `${heightOf(state.mine.level) * 100}%`;
        mine.firstElementChild!.textContent = state.mine.label;
      }
      marks.forEach((mark, level) => mark.classList.toggle("on", level === state.mine?.level));
    },
  };
}
