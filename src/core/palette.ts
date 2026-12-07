import * as d3 from "d3";

import { onTheme, theme } from "./theme";

// Live bindings: reassigned whenever the theme changes, and views re-render on change,
// so `import { INK } from "../core/palette"` always gives the active theme's value.
export let CATEGORICAL: string[] = [];
export let OTHER = "";
export let SURFACE = "";
export let INK = "";
export let INK_2 = "";
export let INK_3 = "";
/** Fine-line / thread tint */
export let LINE = "";
onTheme((t) => {
  CATEGORICAL = t.categorical;
  OTHER = t.other;
  SURFACE = t.sky;
  INK = t.ink;
  INK_2 = t.ink2;
  INK_3 = t.ink3;
  LINE = t.line;
});

/**
 * Stable entity -> color map. Keys get slots in the order given (callers pass keys
 * sorted by importance), so the same entity keeps its color however the view filters.
 * Keys past slot 8 fold into gray "other" instead of inventing hues.
 */
export function colorMap(keys: Iterable<string>): (key: string) => string {
  const map = new Map<string, string>();
  for (const k of keys) {
    if (map.has(k)) continue;
    map.set(k, map.size < CATEGORICAL.length ? CATEGORICAL[map.size] : OTHER);
  }
  return (k) => map.get(k) ?? OTHER;
}

/** Order keys by total weight, heaviest first, so the biggest groups get the strongest slots. */
export function rankKeys<T>(items: T[], key: (d: T) => string, weight: (d: T) => number = () => 1): string[] {
  const totals = d3.rollup(items, (v) => d3.sum(v, weight), key);
  return [...totals.entries()].sort((a, b) => b[1] - a[1]).map((d) => d[0]);
}

/** Single-hue sequential ramp for magnitude on a dark surface: near-surface -> bright. */
export function sequential(domain: [number, number], hue = theme().seqHue, gamma = 0.5) {
  const hi = d3.hcl(hue);
  const lo = d3.hcl(hi.h, 18, 14);
  const top = d3.hcl(hi.h, hi.c * 0.7, 88);
  const interp = d3.interpolateHcl(lo, top);
  return d3.scaleSequential((t: number) => interp(Math.pow(t, gamma))).domain(domain).clamp(true);
}

export function withAlpha(color: string, a: number): string {
  const c = d3.color(color)!;
  c.opacity = a;
  return c.formatRgb();
}

export function lighten(color: string, k: number): string {
  return d3.hcl(color).brighter(k).formatHex();
}
