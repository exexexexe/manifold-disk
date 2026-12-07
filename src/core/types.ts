// The five data shapes every source is converted into, and every view consumes.
// A view declares which shape it accepts; the app offers it whenever a dataset has that shape.

export interface NetNode {
  id: string;
  label: string;
  group: string;
  value: number;
}
export interface NetLink {
  source: string;
  target: string;
  value: number;
}
export interface Network {
  nodes: NetNode[];
  links: NetLink[];
}

export interface Hier {
  name: string;
  value?: number;
  children?: Hier[];
  unit?: string;
}

export interface TimeSeries {
  dates: Date[];
  series: { name: string; values: number[] }[];
  unit?: string;
}

export interface Flow {
  nodes: { name: string; group?: string }[];
  links: { source: number; target: number; value: number }[];
  unit?: string;
}

export interface Events {
  items: { date: Date; value: number; label?: string }[];
  unit?: string;
}

export interface Shapes {
  network?: Network;
  hierarchy?: Hier;
  timeseries?: TimeSeries;
  flow?: Flow;
  events?: Events;
}
export type ShapeKey = keyof Shapes;

export interface Dataset {
  id: string;
  name: string;
  description: string;
  shapes: Shapes;
}

import type { Nav } from "./nav";

export interface Tooltip {
  show(html: string, x: number, y: number): void;
  hide(): void;
}

export interface ViewCtx {
  width: number;
  height: number;
  /** Space covered by the title block (top) and legend (bottom); keep key content inside. */
  inset: { top: number; bottom: number };
  tooltip: Tooltip;
  /** Camera dock: 3D views pass their OrbitControls to `nav.orbit()`. SVG views get it for free. */
  nav: Nav;
}

export interface ViewPlugin<K extends ShapeKey = ShapeKey> {
  id: string;
  name: string;
  blurb: string;
  accepts: K;
  /** 2D views that read the same at any angle (radial ones) may auto-spin. 3D views always can. */
  spin?: boolean;
  /** Draws into `el` (already sized). Returns a cleanup function. */
  render(data: NonNullable<Shapes[K]>, el: HTMLElement, ctx: ViewCtx): () => void;
}

export const SHAPE_LABELS: Record<ShapeKey, string> = {
  network: "Network",
  hierarchy: "Hierarchy",
  timeseries: "Time series",
  flow: "Flow",
  events: "Events",
};
