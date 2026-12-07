import * as d3 from "d3";
import type { Hier, ViewPlugin } from "../core/types";
import { colorMap, INK, INK_2 } from "../core/palette";
import { esc, fmt, swatch } from "../core/tooltip";
import { clip, legend, makeSvg } from "./_shared";

type Node = d3.HierarchyPointNode<Hier>;

const view: ViewPlugin<"hierarchy"> = {
  id: "radial-tree",
  name: "Radial tree",
  blurb: "A dendrogram bent into a circle: the root in the middle, branches splitting outward, and every leaf on the rim like a corona. Branch thickness follows size. Hover a leaf to light its path back to the root.",
  accepts: "hierarchy",
  spin: true,
  render(data, el, { width, height, tooltip, inset }) {
    const unit = data.unit;
    const cy = inset.top + (height - inset.top - inset.bottom) / 2;
    const h = d3
      .hierarchy(data)
      .sum((d) => (d.children?.length ? 0 : d.value ?? 1))
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const leaves = h.leaves().length;
    const R = Math.min(width - 60, height - inset.top - inset.bottom) / 2 - (leaves > 200 ? 20 : 90);
    const root = d3.cluster<Hier>().size([2 * Math.PI, R]).separation((a, b) => (a.parent === b.parent ? 1 : 2))(h) as Node;
    const tops = (root.children ?? []).map((c) => c.data.name);
    const color = colorMap(tops);
    const topOf = (d: Node) => d.ancestors().find((a) => a.depth === 1)?.data.name ?? tops[0];
    const vmax = root.value || 1;
    const w = d3.scaleSqrt([0, vmax], [0.5, 9]);

    const { svg, glow, stellar } = makeSvg(el, width, height);
    const g = svg.append("g").attr("transform", `translate(${width / 2},${cy})`);
    const link = d3
      .linkRadial<d3.HierarchyPointLink<Hier>, Node>()
      .angle((d) => d.x)
      .radius((d) => d.y);

    // Faint guide rings at each depth.
    for (let k = 1; k <= root.height; k++) g.append("circle").attr("r", (R * k) / root.height).attr("fill", "none").attr("stroke", "rgba(255,255,255,.035)");

    const links = root.links() as d3.HierarchyPointLink<Hier>[];
    const paths = g
      .append("g")
      .attr("fill", "none")
      .attr("stroke-linecap", "round")
      .attr("filter", stellar)
      .selectAll("path")
      .data(links)
      .join("path")
      .attr("d", link)
      .attr("stroke", (l) => (l.source.depth === 0 ? d3.hcl(color(topOf(l.target))).brighter(0.4).formatHex() : color(topOf(l.target))))
      .attr("stroke-opacity", 0.55)
      .attr("stroke-width", (l) => w(l.target.value ?? 0))
      .attr("stroke-dasharray", function () {
        const n = (this as SVGPathElement).getTotalLength();
        return `${n} ${n}`;
      })
      .attr("stroke-dashoffset", function () {
        return (this as SVGPathElement).getTotalLength();
      });
    paths
      .transition()
      .delay((l) => l.source.depth * 380)
      .duration(700)
      .ease(d3.easeCubicOut)
      .attr("stroke-dashoffset", 0);

    const nodes = root.descendants() as Node[];
    const dots = g
      .append("g")
      .selectAll("circle")
      .data(nodes)
      .join("circle")
      .attr("transform", (d) => `rotate(${(d.x * 180) / Math.PI - 90}) translate(${d.y},0)`)
      .attr("r", 0)
      .attr("fill", (d) => (d.depth === 0 ? INK : d3.hcl(color(topOf(d))).brighter(d.children ? 0.2 : 0.9).formatHex()))
      .attr("filter", (d) => (d.children ? null : glow))
      .style("cursor", "default");
    dots
      .transition()
      .delay((d) => d.depth * 380 + 300)
      .duration(400)
      .attr("r", (d) => (d.depth === 0 ? 5 : d.children ? 2.2 : Math.max(1.2, Math.min(4, 1 + Math.sqrt((d.value ?? 0) / vmax) * 14))));

    if (leaves <= 200) {
      g.append("g")
        .attr("font-size", 10)
        .attr("fill", INK_2)
        .selectAll("text")
        .data(root.leaves() as Node[])
        .join("text")
        .attr("transform", (d) => `rotate(${(d.x * 180) / Math.PI - 90}) translate(${d.y + 8},0) rotate(${d.x >= Math.PI ? 180 : 0})`)
        .attr("dy", "0.32em")
        .attr("text-anchor", (d) => (d.x < Math.PI ? "start" : "end"))
        .attr("opacity", 0)
        .text((d) => clip(d.data.name, 80, 5.6))
        .transition()
        .delay(root.height * 380 + 400)
        .duration(600)
        .attr("opacity", 1);
    }

    dots
      .on("mouseenter", (e: MouseEvent, d) => {
        const path = new Set(d.ancestors());
        paths.attr("stroke-opacity", (l) => (path.has(l.target) ? 1 : 0.12)).attr("filter", (l) => (path.has(l.target) ? glow : null));
        const trail = d
          .ancestors()
          .reverse()
          .slice(1)
          .map((a) => esc(a.data.name))
          .join(" <span class='muted'>›</span> ");
        tooltip.show(`<div class="tt-row">${swatch(color(topOf(d)))}<span>${trail || esc(d.data.name)}</span></div><div class="tt-row"><b>${fmt.value(d.value ?? 0, unit)}</b><span class="muted">${(((d.value ?? 0) / vmax) * 100).toFixed(1)}%</span></div>`, e.clientX, e.clientY);
      })
      .on("mouseleave", () => {
        paths.attr("stroke-opacity", 0.55).attr("filter", null);
        tooltip.hide();
      });
    legend(el, tops.slice(0, 8).map((t) => ({ name: t, color: color(t) })));
    return () => svg.selectAll("*").interrupt();
  },
};
export default view;
