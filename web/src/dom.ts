import type { Address } from "viem";

export type Child = Node | string | number | false | null | undefined | Child[];
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value === undefined || value === null) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key === "class") el.className = String(value);
    else if (key in el && !key.includes("-") && key !== "style") (el as unknown as Props)[key] = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  add(el, children);
  return el;
}

function add(el: Element, children: Child[]) {
  for (const child of children) {
    if (Array.isArray(child)) add(el, child);
    else if (child instanceof Node) el.append(child);
    else if (child !== false && child !== null && child !== undefined) el.append(String(child));
  }
}

export const fill = (el: Element, ...children: Child[]) => {
  el.replaceChildren();
  add(el, children);
};

const ICONS = {
  lock: '<rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  out: '<path d="M8 16 17 7M9 7h8v8"/>',
  drop: '<path d="M12 3s7 7.2 7 11.7A7 7 0 0 1 5 14.700C5 10.200 12 3 12 3Z"/>',
  people: '<circle cx="9" cy="8.500" r="3.500"/><path d="M2.500 20c.600-3.600 3.200-5.500 6.500-5.500s5.900 1.900 6.500 5.500M16 5.300a3.500 3.500 0 0 1 0 6.400M18.500 15c1.700.8 2.700 2.500 3 5"/>',
};

export function icon(name: keyof typeof ICONS) {
  const span = h("span", { class: `icon ${name}`, "aria-hidden": "true" });
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
}

export const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const usd = (units: bigint) => {
  const dollars = Number(units) / 1e6;
  return `$${Math.abs(dollars - Math.round(dollars)) < 0.005 ? whole.format(dollars) : cents.format(dollars)}`;
};

export const amount = (units: bigint) => {
  const value = Number(units) / 1e6;
  return value !== 0 && value < 100 ? value.toLocaleString("en-US", { maximumSignificantDigits: 4 }) : whole.format(Math.floor(value));
};

const digitsOf = (value: number) => (value >= 1 ? 2 : Math.min(18, 2 - Math.floor(Math.log10(value))));
const trimmed = (value: number) => Math.max(2, value.toFixed(digitsOf(value)).replace(/0+$/, "").split(".")[1]?.length ?? 0);

export const price = (value: number, digits = trimmed(value)) => `$${value.toFixed(digits)}`;

export const ladder = (values: number[]) => {
  const digits = Math.max(...values.map(trimmed));
  return values.map((value) => price(value, digits));
};

export function duration(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const [d, hrs, min, sec] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60];
  if (d > 0) return `${d}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${String(min).padStart(2, "0")}m`;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export const same = (a?: Address, b?: Address) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
