import * as d3 from "d3";
import type { Hier, ViewPlugin } from "../core/types";
import { colorMap, INK, INK_2, SURFACE } from "../core/palette";
import { esc, fmt, swatch } from "../core/tooltip";
import { clip, makeSvg } from "./_shared";

type Node = d3.HierarchyRectangularNode<Hier>;

const view: ViewPlugin<"hierarchy"> = {
  id: "treemap",
  name: "Treemap",
  blurb: "Every item is a tile whose area is its size, nested inside its category. The biggest things are impossible to miss, and the texture of small tiles shows how fragmented each category is. Scroll to zoom into the small tiles.",
  accepts: "hierarchy",
  render(data, el, { width, height, tooltip, inset }) {
    const unit = data.unit;
    const m = { top: inset.top + 6, right: 24, bottom: inset.bottom + 6, left: 24 };
    const W = width - m.left - m.right;
    const H = height - m.top - m.bottom;
    const h = d3
      .hierarchy(data)
      .sum((d) => (d.children?.length ? 0 : d.value ?? 1))
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const root = d3
      .treemap<Hier>()
      .tile(d3.treemapSquarify.ratio(1.2))
      .size([W, H])
      .paddingOuter(3)
      .paddingTop((d) => (d.depth === 1 && d.children ? 20 : d.depth > 1 && d.children ? 3 : 0))
      .paddingInner(1.5)
      .round(true)(h) as Node;
    const tops = (root.children ?? []).map((c) => c.data.name);
    const color = colorMap(tops);
    const topOf = (d: Node) => d.ancestors().find((a) => a.depth === 1)?.data.name ?? tops[0];
    const total = root.value || 1;

    const { svg, glow, stellar } = makeSvg(el, width, height);
    const g = svg.append("g").attr("transform", `translate(${m.left},${m.top})`);

    const groups = g
      .append("g")
      .selectAll("g")
      .data((root.children ?? []) as Node[])
      .join("g");
    groups
      .append("rect")
      .attr("x", (d) => d.x0)
      .attr("y", (d) => d.y0)
      .attr("width", (d) => d.x1 - d.x0)
      .attr("height", (d) => d.y1 - d.y0)
      .attr("rx", 6)
      .attr("fill", (d) => color(d.data.name))
      .attr("fill-opacity", 0.07)
      .attr("stroke", (d) => color(d.data.name))
      .attr("stroke-opacity", 0.5);
    groups
      .filter((d) => !!d.children)
      .append("text")
      .attr("x", (d) => d.x0 + 8)
      .attr("y", (d) => d.y0 + 14)
      .attr("fill", INK)
      .attr("font-size", 11.5)
      .attr("font-weight", 600)
      .text((d) => clip(`${d.data.name}  ${fmt.value(d.value ?? 0, unit)}`, d.x1 - d.x0 - 14, 6.6));

    const leaves = root.leaves() as Node[];
    const cells = g
      .append("g")
      .attr("filter", stellar)
      .selectAll("rect")
      .data(leaves)
      .join("rect")
      .attr("x", (d) => (d.x0 + d.x1) / 2)
      .attr("y", (d) => (d.y0 + d.y1) / 2)
      .attr("width", 0)
      .attr("height", 0)
      .attr("rx", 2.5)
      .attr("fill", (d) => {
        const c = d3.hcl(color(topOf(d)));
        c.l += (d.depth - 2) * 6 + (((d.value ?? 0) / total) * 400 > 1 ? 6 : 0);
        return c.formatHex();
      })
      .attr("fill-opacity", 0.42);
    cells
      .transition()
      .delay((d) => 150 + ((d.x0 + d.y0) / (W + H)) * 900)
      .duration(650)
      .ease(d3.easeCubicOut)
      .attr("x", (d) => d.x0)
      .attr("y", (d) => d.y0)
      .attr("width", (d) => Math.max(0, d.x1 - d.x0))
      .attr("height", (d) => Math.max(0, d.y1 - d.y0));

    g.append("g")
      .attr("pointer-events", "none")
      .selectAll("text")
      .data(leaves.filter((d) => d.x1 - d.x0 > 46 && d.y1 - d.y0 > 26))
      .join("text")
      .attr("x", (d) => d.x0 + 6)
      .attr("y", (d) => d.y0 + 15)
      .attr("fill", INK)
      .attr("font-size", 10.5)
      .attr("font-weight", 500)
      .attr("opacity", 0)
      .call((t) =>
        t
          .append("tspan")
          .text((d) => clip(d.data.name, d.x1 - d.x0 - 10, 6)),
      )
      .call((t) =>
        t
          .append("tspan")
          .attr("x", (d) => d.x0 + 6)
          .attr("dy", "1.3em")
          .attr("fill", INK_2)
          .attr("font-size", 9.5)
          .text((d) => (d.y1 - d.y0 > 40 ? fmt.value(d.value ?? 0, unit) : "")),
      )
      .transition()
      .delay(1100)
      .duration(500)
      .attr("opacity", 1);

    cells
      .on("mouseenter", function (e: MouseEvent, d) {
        d3.select(this).attr("fill-opacity", 0.95).attr("stroke", SURFACE).attr("filter", glow);
        const trail = d
          .ancestors()
          .reverse()
          .slice(1)
          .map((a) => esc(a.data.name))
          .join(" <span class='muted'>›</span> ");
        tooltip.show(`<div class="tt-row">${swatch(color(topOf(d)))}<span>${trail}</span></div><div class="tt-row"><b>${fmt.value(d.value ?? 0, unit)}</b><span class="muted">${(((d.value ?? 0) / total) * 100).toFixed(2)}% of all</span></div>`, e.clientX, e.clientY);
      })
      .on("mouseleave", function () {
        d3.select(this).attr("fill-opacity", 0.42).attr("stroke", null).attr("filter", null);
        tooltip.hide();
      });
    return () => svg.selectAll("*").interrupt();
  },
};
export default view;
