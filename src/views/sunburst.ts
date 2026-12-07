import * as d3 from "d3";
import type { Hier, ViewPlugin } from "../core/types";
import { colorMap, INK, INK_2, INK_3, SURFACE } from "../core/palette";
import { esc, fmt, swatch } from "../core/tooltip";
import { clip, makeSvg } from "./_shared";

type Node = d3.HierarchyRectangularNode<Hier> & { current?: Arc; target?: Arc };
type Arc = { x0: number; x1: number; y0: number; y1: number };

const view: ViewPlugin<"hierarchy"> = {
  id: "sunburst",
  name: "Sunburst",
  blurb: "Concentric rings of nested categories, where each slice's angle is its size. Click a slice to zoom into it and click the centre to go back up.",
  spin: true,
  accepts: "hierarchy",
  render(data, el, { width, height, tooltip, inset }) {
    const cy = inset.top + (height - inset.top - inset.bottom) / 2;
    const avail = Math.min(width - 40, height - inset.top - inset.bottom);
    const unit = data.unit;
    const h = d3
      .hierarchy(data)
      .sum((d) => (d.children?.length ? 0 : d.value ?? 1))
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const root = d3.partition<Hier>().size([2 * Math.PI, h.height + 1])(h) as Node;
    root.each((d) => (d.current = { x0: d.x0, x1: d.x1, y0: d.y0, y1: d.y1 }));
    const tops = (root.children ?? []).map((c) => c.data.name);
    const color = colorMap(tops);
    const topOf = (d: Node) => d.ancestors().find((a) => a.depth === 1)?.data.name ?? "";
    const fillOf = (d: Node) => {
      const c = d3.hcl(color(topOf(d)));
      c.l += (d.depth - 1) * 7;
      c.c *= 1 - (d.depth - 1) * 0.12;
      return c.formatHex();
    };

    const visibleRings = Math.min(4, h.height);
    const radius = (avail + 40) / 2 / (visibleRings + 1.05);
    const arc = d3
      .arc<Arc>()
      .startAngle((d) => d.x0)
      .endAngle((d) => d.x1)
      .padAngle((d) => Math.min((d.x1 - d.x0) / 2, 0.004))
      .padRadius(radius * 1.5)
      .innerRadius((d) => d.y0 * radius)
      .outerRadius((d) => Math.max(d.y0 * radius, d.y1 * radius - 2))
      .cornerRadius(3);

    const { svg, glow, stellar } = makeSvg(el, width, height);
    const g = svg.append("g").attr("transform", `translate(${width / 2},${cy})`);
    const visible = (d: Arc) => d.y1 <= visibleRings + 1 && d.y0 >= 1 && d.x1 > d.x0;
    const labelVisible = (d: Arc) => d.y1 <= visibleRings + 1 && d.y0 >= 1 && (d.y1 - d.y0) * (d.x1 - d.x0) > 0.05;
    const labelTransform = (d: Arc) => {
      const x = (((d.x0 + d.x1) / 2) * 180) / Math.PI;
      const y = ((d.y0 + d.y1) / 2) * radius;
      return `rotate(${x - 90}) translate(${y},0) rotate(${x < 180 ? 0 : 180})`;
    };

    const nodes = root.descendants().slice(1) as Node[];
    const path = g
      .append("g")
      .attr("filter", stellar)
      .selectAll("path")
      .data(nodes)
      .join("path")
      .attr("fill", fillOf)
      .attr("fill-opacity", (d) => (visible(d.current!) ? (d.children ? 0.72 : 0.48) : 0))
      .attr("pointer-events", (d) => (visible(d.current!) ? "auto" : "none"))
      .attr("d", (d) => arc({ ...d.current!, x1: d.current!.x0 }))
      .style("cursor", (d) => (d.children ? "pointer" : "default"));
    path
      .transition()
      .delay((d) => d.depth * 180 + (d.x0 / (2 * Math.PI)) * 500)
      .duration(800)
      .ease(d3.easeCubicOut)
      .attrTween("d", (d) => {
        const i = d3.interpolate(d.current!.x0, d.current!.x1);
        return (t) => arc({ ...d.current!, x1: i(t) })!;
      });

    const label = g
      .append("g")
      .attr("pointer-events", "none")
      .attr("text-anchor", "middle")
      .selectAll("text")
      .data(nodes)
      .join("text")
      .attr("dy", "0.35em")
      .attr("fill", INK)
      .attr("font-size", 10.5)
      .attr("font-weight", 500)
      .attr("fill-opacity", 0)
      .attr("transform", (d) => labelTransform(d.current!))
      .text((d) => clip(d.data.name, radius - 10, 6));
    label.transition().delay(1200).duration(600).attr("fill-opacity", (d) => +labelVisible(d.current!));

    const center = g.append("g").style("cursor", "pointer");
    center.append("circle").attr("r", radius - 4).attr("fill", SURFACE).attr("stroke", "rgba(255,255,255,.06)");
    const cTitle = center.append("text").attr("text-anchor", "middle").attr("dy", "-0.2em").attr("fill", INK).attr("font-size", 15).attr("font-weight", 600);
    const cValue = center.append("text").attr("text-anchor", "middle").attr("dy", "1.3em").attr("fill", INK_2).attr("font-size", 12);
    const cHint = center.append("text").attr("text-anchor", "middle").attr("dy", "3.1em").attr("fill", INK_3).attr("font-size", 10);
    let focus: Node = root;
    const setCenter = (d: Node) => {
      cTitle.text(clip(d.data.name, radius * 1.6, 8));
      cValue.text(fmt.value(d.value ?? 0, unit));
      cHint.text(d === root ? "" : "click to go up");
    };
    setCenter(root);

    const clicked = (_: unknown, p: Node) => {
      if (!p) return;
      focus = p;
      root.each((d: Node) => {
        d.target = {
          x0: Math.max(0, Math.min(1, (d.x0 - p.x0) / (p.x1 - p.x0))) * 2 * Math.PI,
          x1: Math.max(0, Math.min(1, (d.x1 - p.x0) / (p.x1 - p.x0))) * 2 * Math.PI,
          y0: Math.max(0, d.y0 - p.depth),
          y1: Math.max(0, d.y1 - p.depth),
        };
      });
      setCenter(p);
      const t = svg.transition().duration(850).ease(d3.easeCubicInOut);
      path
        .transition(t as any)
        .tween("data", (d) => {
          const i = d3.interpolate(d.current!, d.target!);
          return (t) => (d.current = i(t));
        })
        .filter(function (d) {
          return +(this as SVGPathElement).getAttribute("fill-opacity")! > 0 || visible(d.target!);
        })
        .attr("fill-opacity", (d) => (visible(d.target!) ? (d.children ? 0.72 : 0.48) : 0))
        .attr("pointer-events", (d) => (visible(d.target!) ? "auto" : "none"))
        .attrTween("d", (d) => () => arc(d.current!)!);
      label
        .filter(function (d) {
          return +(this as SVGTextElement).getAttribute("fill-opacity")! > 0 || labelVisible(d.target!);
        })
        .transition(t as any)
        .attr("fill-opacity", (d) => +labelVisible(d.target!))
        .attrTween("transform", (d) => () => labelTransform(d.current!));
    };
    path.filter((d) => !!d.children).on("click", clicked);
    center.on("click", () => clicked(null, (focus.parent as Node) ?? root));

    path
      .on("mouseenter", function (e: MouseEvent, d) {
        d3.select(this).attr("filter", glow).attr("fill", d3.hcl(fillOf(d)).brighter(0.5).formatHex());
        const trail = d
          .ancestors()
          .reverse()
          .slice(1)
          .map((a) => esc(a.data.name))
          .join(" <span class='muted'>›</span> ");
        const pct = ((d.value ?? 0) / (focus.value || 1)) * 100;
        tooltip.show(
          `<div class="tt-row">${swatch(color(topOf(d)))}<span>${trail}</span></div><div class="tt-row"><b>${fmt.value(d.value ?? 0, unit)}</b><span class="muted">${pct.toFixed(1)}% of ${esc(focus.data.name)}</span></div>`,
          e.clientX,
          e.clientY,
        );
      })
      .on("mouseleave", function (_, d) {
        d3.select(this).attr("filter", null).attr("fill", fillOf(d));
        tooltip.hide();
      });

    return () => svg.selectAll("*").interrupt();
  },
};
export default view;
