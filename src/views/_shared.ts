import * as d3 from "d3";

export type Svg = d3.Selection<SVGSVGElement, unknown, null, undefined>;

let uid = 0;
/** Unique id prefix so gradients/filters from different views never collide. */
export const nextId = (p: string) => `${p}-${++uid}`;

/** Full-size SVG with a soft glow filter available as `url(#<glow>)`. */
export function makeSvg(el: HTMLElement, width: number, height: number) {
  const svg = d3
    .select(el)
    .append("svg")
    .attr("xmlns", "http://www.w3.org/2000/svg")
    .attr("width", width)
    .attr("height", height)
    .attr("viewBox", `0 0 ${width} ${height}`)
    .style("display", "block") as Svg;
  const defs = svg.append("defs");
  const glow = nextId("glow");
  const f = defs.append("filter").attr("id", glow).attr("x", "-50%").attr("y", "-50%").attr("width", "200%").attr("height", "200%");
  f.append("feGaussianBlur").attr("stdDeviation", 6).attr("result", "b");
  const m = f.append("feMerge");
  m.append("feMergeNode").attr("in", "b");
  m.append("feMergeNode").attr("in", "SourceGraphic");
  const soft = nextId("soft");
  defs.append("filter").attr("id", soft).append("feGaussianBlur").attr("stdDeviation", 18);

  // "Stellar": marks look made of starlight, like the 3D space views. A faint halo of the
  // shape itself, then fine star specks visible only inside the shape. Put it on a group of
  // marks and it follows every transition and zoom.
  const stellar = nextId("stellar");
  const st = defs
    .append("filter")
    .attr("id", stellar)
    .attr("x", "-5%")
    .attr("y", "-5%")
    .attr("width", "110%")
    .attr("height", "110%")
    .attr("color-interpolation-filters", "sRGB");
  st.append("feTurbulence").attr("type", "fractalNoise").attr("baseFrequency", 0.85).attr("numOctaves", 1).attr("seed", 7).attr("result", "noise");
  st.append("feColorMatrix").attr("in", "noise").attr("type", "matrix").attr("values", "0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  14 0 0 0 -9.6").attr("result", "specks");
  st.append("feComposite").attr("in", "specks").attr("in2", "SourceAlpha").attr("operator", "in").attr("result", "inside");
  st.append("feGaussianBlur").attr("in", "SourceGraphic").attr("stdDeviation", 7).attr("result", "blur");
  st.append("feComponentTransfer").attr("in", "blur").attr("result", "halo").append("feFuncA").attr("type", "linear").attr("slope", 0.55);
  const sm = st.append("feMerge");
  sm.append("feMergeNode").attr("in", "halo");
  sm.append("feMergeNode").attr("in", "SourceGraphic");
  sm.append("feMergeNode").attr("in", "inside");
  return { svg, defs, glow: `url(#${glow})`, soft: `url(#${soft})`, stellar: `url(#${stellar})` };
}

/** Hi-DPI canvas filling the element. */
export function makeCanvas(el: HTMLElement, width: number, height: number) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = document.createElement("canvas");
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.style.width = width + "px";
  canvas.style.height = height + "px";
  canvas.style.display = "block";
  el.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);
  return { canvas, ctx, dpr };
}

export const ease = d3.easeCubicOut;

/** Truncates a label to fit roughly `px` at ~6.5px per char. */
export function clip(s: string, px: number, charW = 6.5): string {
  const n = Math.floor(px / charW);
  return s.length <= n ? s : n <= 1 ? "" : s.slice(0, n - 1) + "…";
}

/** Legend row of swatches as HTML, docked top-left of the stage. */
export function legend(el: HTMLElement, items: { name: string; color: string }[], onHover?: (name: string | null) => void) {
  const box = document.createElement("div");
  box.className = "legend";
  for (const it of items) {
    const row = document.createElement("div");
    row.className = "legend-item";
    row.innerHTML = `<i class="sw" style="background:${it.color}"></i><span>${it.name}</span>`;
    if (onHover) {
      row.addEventListener("mouseenter", () => onHover(it.name));
      row.addEventListener("mouseleave", () => onHover(null));
    }
    box.appendChild(row);
  }
  el.appendChild(box);
  return box;
}
