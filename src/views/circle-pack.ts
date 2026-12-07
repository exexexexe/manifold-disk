import * as d3 from "d3";
import type { Hier, ViewPlugin } from "../core/types";
import { colorMap, INK, INK_2 } from "../core/palette";
import { esc, fmt, swatch } from "../core/tooltip";
import { clip, makeSvg, nextId } from "./_shared";

type Node = d3.HierarchyCircularNode<Hier>;

const view: ViewPlugin<"hierarchy"> = {
  id: "circle-pack",
  name: "Bubble universe",
  blurb: "Bubbles inside bubbles, each one sized by its total. Click a bubble to zoom in and click the background to zoom out.",
  accepts: "hierarchy",
  render(data, el, { width, height, tooltip }) {
    const unit = data.unit;
    const size = Math.min(width, height) - 40;
    const root = d3
      .pack<Hier>()
      .size([size, size])
      .padding((d) => (d.depth === 0 ? 14 : 4))(
      d3
        .hierarchy(data)
        .sum((d) => (d.children?.length ? 0 : d.value ?? 1))
        .sort((a, b) => (b.value ?? 0) - (a.value ?? 0)),
    );
    const tops = (root.children ?? []).map((c) => c.data.name);
    const color = colorMap(tops);
    const topOf = (d: Node) => d.ancestors().find((a) => a.depth === 1)?.data.name ?? tops[0];

    const { svg, defs, glow, stellar } = makeSvg(el, width, height);
    // One radial gradient per top-level group: lit from upper-left like a glass sphere.
    const grad = new Map<string, string>();
    for (const t of tops) {
      const id = nextId("sph");
      const c = color(t);
      const rg = defs.append("radialGradient").attr("id", id).attr("cx", "35%").attr("cy", "30%").attr("r", "75%");
      rg.append("stop").attr("offset", "0%").attr("stop-color", d3.hcl(c).brighter(1.2).formatHex());
      rg.append("stop").attr("offset", "55%").attr("stop-color", c);
      rg.append("stop").attr("offset", "100%").attr("stop-color", d3.hcl(c).darker(1.4).formatHex());
      grad.set(t, `url(#${id})`);
    }

    const g = svg.append("g");
    let focus: Node = root;
    let view: [number, number, number] = [root.x, root.y, root.r * 2];

    const nodes = root.descendants().slice(1);
    const circle = g
      .append("g")
      .attr("filter", stellar)
      .selectAll("circle")
      .data(nodes)
      .join("circle")
      .attr("fill", (d) => (d.children ? d3.hcl(color(topOf(d))).darker(2.6 - d.depth * 0.35).formatHex() : grad.get(topOf(d))!))
      .attr("fill-opacity", (d) => (d.children ? 0.35 : 0.72))
      .attr("stroke", (d) => (d.children ? color(topOf(d)) : "none"))
      .attr("stroke-opacity", 0.45)
      .attr("stroke-width", 1)
      .style("cursor", (d) => (d.children ? "zoom-in" : "default"));

    const label = g
      .selectAll("text")
      .data(nodes)
      .join("text")
      .attr("text-anchor", "middle")
      .attr("pointer-events", "none")
      .attr("fill", INK)
      .attr("font-weight", (d) => (d.children ? 600 : 500))
      .style("paint-order", "stroke")
      .attr("stroke", "rgba(0,0,0,.55)")
      .attr("stroke-width", 3);

    const zoomTo = (v: [number, number, number]) => {
      const k = size / v[2];
      view = v;
      const tx = (d: Node) => (d.x - v[0]) * k + width / 2;
      const ty = (d: Node) => (d.y - v[1]) * k + height / 2;
      circle.attr("cx", tx).attr("cy", ty).attr("r", (d) => d.r * k);
      label
        .attr("x", tx)
        .attr("y", (d) => (d.children && d.parent === focus ? ty(d) - d.r * k + 18 : ty(d)))
        .attr("dy", "0.35em")
        .attr("font-size", (d) => Math.max(9, Math.min(d.children ? 15 : 13, d.r * k * 0.3)))
        .text((d) => {
          const r = d.r * k;
          if (d.parent !== focus) return "";
          if (r < 14) return "";
          return clip(d.data.name, r * 1.8, Math.max(9, Math.min(13, r * 0.3)) * 0.6);
        });
    };

    // Entrance: everything grows from the centre.
    zoomTo([root.x, root.y, root.r * 2]);
    circle
      .attr("r", 0)
      .transition()
      .delay((d) => d.depth * 220 + Math.random() * 300)
      .duration(900)
      .ease(d3.easeBackOut.overshoot(1.2))
      .attr("r", (d) => d.r * (size / view[2]));

    const zoom = (p: Node) => {
      focus = p;
      const t = svg
        .transition()
        .duration(800)
        .ease(d3.easeCubicInOut)
        .tween("zoom", () => {
          const i = d3.interpolateZoom(view, [p.x, p.y, p.r * 2]);
          return (t) => zoomTo(i(t));
        });
      t.on("end", () => zoomTo(view));
    };
    circle.on("click", (e: MouseEvent, d) => {
      if (!d.children) return;
      e.stopPropagation();
      zoom(focus === d ? (d.parent ?? root) : d);
    });
    svg.on("click", () => zoom((focus.parent as Node) ?? root));

    let tip = "";
    circle
      .on("mouseenter", function (e: MouseEvent, d) {
        d3.select(this).attr("filter", glow).attr("stroke-opacity", 1);
        const trail = d.ancestors().reverse().slice(1).map((a) => esc(a.data.name)).join(" <span class='muted'>›</span> ");
        tip = `<div class="tt-row">${swatch(color(topOf(d)))}<span>${trail}</span></div><div class="tt-row"><b>${fmt.value(d.value ?? 0, unit)}</b>${d.children ? `<span class="muted">${d.leaves().length} items</span>` : ""}</div>`;
        tooltip.show(tip, e.clientX, e.clientY);
      })
      .on("mousemove", (e: MouseEvent) => tooltip.show(tip, e.clientX, e.clientY))
      .on("mouseleave", function () {
        d3.select(this).attr("filter", null).attr("stroke-opacity", 0.45);
        tooltip.hide();
      });

    svg.append("text").attr("x", 16).attr("y", height - 16).attr("fill", INK_2).attr("font-size", 11).text(`${data.name} · ${fmt.value(root.value ?? 0, unit)}`);

    return () => svg.selectAll("*").interrupt();
  },
};
export default view;
