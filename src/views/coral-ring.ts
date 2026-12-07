import * as d3 from "d3";
import type { Hier, ViewPlugin } from "../core/types";
import { colorMap, INK, INK_3, SURFACE } from "../core/palette";
import { esc, fmt, swatch } from "../core/tooltip";
import { clip, makeSvg } from "./_shared";

type Node = d3.HierarchyNode<Hier>;

const view: ViewPlugin<"hierarchy"> = {
  id: "coral-ring",
  name: "Coral ring",
  blurb: "A ring of light where every category owns an arc, and each item grows outward from it like coral: bigger items reach further and branch more. The densest, longest reefs are where the weight is. Hover a branch to read it.",
  accepts: "hierarchy",
  spin: true,
  render(data, el, { width, height, tooltip, inset }) {
    const unit = data.unit;
    const cy = inset.top + (height - inset.top - inset.bottom) / 2;
    const R = Math.min(width - 40, height - inset.top - inset.bottom) / 2;
    const r0 = R * 0.36;
    const reach = R - r0 - 14;
    const rand = d3.randomLcg(17);
    const gauss = d3.randomNormal.source(rand)(0, 1);
    const root = d3
      .hierarchy(data)
      .sum((d) => (d.children?.length ? 0 : d.value ?? 1))
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const tops = (root.children ?? [root]) as Node[];
    const color = colorMap(tops.map((t) => t.data.name));
    const topOf = (d: Node) => d.ancestors().find((a) => a.depth === 1) ?? root;
    // Leaves in ring order (grouped by top category); the largest 700 grow coral, the rest are ring dots.
    const leaves = root.leaves();
    const grow = new Set([...leaves].sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, 700));
    const vmax = d3.max(leaves, (l) => l.value ?? 0) || 1;
    const gap = 0.05;
    const span = 2 * Math.PI - gap * tops.length;
    const angle = new Map<Node, number>();
    const total = root.value || 1;
    let a = gap / 2;
    const arcs: { top: Node; a0: number; a1: number }[] = [];
    for (const t of tops) {
      const w = ((t.value ?? 0) / total) * span;
      const ls = t.leaves();
      ls.forEach((l, i) => angle.set(l, a + ((i + 0.5) / ls.length) * w));
      arcs.push({ top: t, a0: a, a1: a + w });
      a += w + gap;
    }
    // Dot budget so thousands of items still render quickly.
    const budget = 45000 / Math.max(1, grow.size);

    const { svg, glow, stellar } = makeSvg(el, width, height);
    const g = svg.append("g").attr("transform", `translate(${width / 2},${cy})`);
    const pt = (ang: number, r: number) => [Math.sin(ang) * r, -Math.cos(ang) * r];

    // Faint guide rings
    for (const k of [0.45, 0.75, 1]) g.append("circle").attr("r", r0 + reach * k).attr("fill", "none").attr("stroke", "rgba(255,255,255,.04)").attr("stroke-dasharray", k === 1 ? "2 5" : null);

    // ── Coral: a random-walk stem per item that forks into side branches, drawn as dotted strokes.
    type Coral = { leaf: Node; tip: [number, number]; d: [string, string, string] };
    const corals: Coral[] = [];
    for (const leaf of leaves) {
      if (!grow.has(leaf)) continue;
      const t = Math.sqrt((leaf.value ?? 0) / vmax);
      const len = reach * (0.18 + 0.82 * t) * (0.8 + rand() * 0.35);
      const paths = ["", "", ""];
      let dots = 0;
      let tip: [number, number] = [0, 0];
      let far = 0;
      const branch = (ang: number, r: number, heading: number, length: number, gen: number) => {
        let x = Math.sin(ang) * r, y = -Math.cos(ang) * r;
        let h = heading;
        const step = 2.6;
        for (let s = 0; s < length && dots < budget; s += step) {
          h += gauss() * 0.16;
          x += Math.sin(h) * step;
          y += -Math.cos(h) * step;
          const dist = Math.hypot(x, y);
          if (dist > r0 + reach) break;
          paths[Math.min(2, gen)] += `M${x.toFixed(1)},${y.toFixed(1)}h0`;
          dots++;
          if (dist > far) (far = dist), (tip = [x, y]);
          if (gen < 4 && rand() < 0.07 + 0.05 * t && s > 6) {
            const side = rand() < 0.5 ? -1 : 1;
            branch(Math.atan2(x, -y), dist, h + side * (0.45 + rand() * 0.5), (length - s) * (0.35 + rand() * 0.35), gen + 1);
          }
        }
      };
      const ang = angle.get(leaf)! + gauss() * 0.004;
      branch(ang, r0 + 3, ang, len, 0);
      corals.push({ leaf, tip, d: paths as [string, string, string] });
    }

    const reef = g.append("g").attr("filter", stellar).attr("stroke-linecap", "round").attr("fill", "none");
    const sel = reef
      .selectAll("g")
      .data(corals)
      .join("g")
      .attr("opacity", 0)
      .style("cursor", "default");
    const tone = (c: Coral, gen: number) => {
      const h = d3.hcl(color(topOf(c.leaf).data.name));
      h.l += gen * 9;
      return h.formatHex();
    };
    sel.each(function (c) {
      const s = d3.select(this);
      c.d.forEach((d, gen) => {
        if (d) s.append("path").attr("d", d).attr("stroke", tone(c, gen)).attr("stroke-width", [1.9, 1.5, 1.2][gen]).attr("stroke-opacity", [0.85, 0.6, 0.4][gen]);
      });
    });
    sel
      .transition()
      .delay((c) => 300 + (angle.get(c.leaf)! / (2 * Math.PI)) * 1400)
      .duration(900)
      .attr("opacity", 1);

    // ── The ring itself: a dense band of dots, one arc per category.
    const band = g.append("g").attr("filter", stellar).attr("stroke-linecap", "round");
    for (const arc of arcs) {
      let d = "";
      const n = Math.max(30, Math.round((arc.a1 - arc.a0) * r0 * 2.4));
      for (let i = 0; i < n * 3; i++) {
        const ang = arc.a0 + rand() * (arc.a1 - arc.a0);
        const [x, y] = pt(ang, r0 + gauss() * 2.6);
        d += `M${x.toFixed(1)},${y.toFixed(1)}h0`;
      }
      band.append("path").attr("d", d).attr("stroke", d3.hcl(color(arc.top.data.name)).brighter(0.4).formatHex()).attr("stroke-width", 1.7).attr("stroke-opacity", 0.9);
      const mid = (arc.a0 + arc.a1) / 2;
      if (arc.a1 - arc.a0 > 0.12) {
        const [x, y] = pt(mid, r0 - 18);
        g.append("text")
          .attr("x", x)
          .attr("y", y)
          .attr("dy", "0.35em")
          .attr("text-anchor", "middle")
          .attr("fill", INK_3)
          .attr("font-size", 10)
          .attr("transform", () => {
            const deg = (mid * 180) / Math.PI; // keep labels upright on the lower half
            return `rotate(${deg > 90 && deg < 270 ? deg + 180 : deg} ${x} ${y})`;
          })
          .text(clip(arc.top.data.name, (arc.a1 - arc.a0) * (r0 - 18) - 6, 6));
      }
    }

    // Tags on the biggest reefs, like callouts.
    const tagged = [...corals].sort((a, b) => (b.leaf.value ?? 0) - (a.leaf.value ?? 0)).slice(0, 7);
    const tags = g.append("g").attr("pointer-events", "none").attr("opacity", 0);
    for (const c of tagged) {
      const [x, y] = c.tip;
      const name = clip(c.leaf.data.name, 120, 6.2);
      const w = name.length * 6.2 + 12;
      const tx = x + (x >= 0 ? 6 : -6 - w);
      tags.append("rect").attr("x", tx).attr("y", y - 8).attr("width", w).attr("height", 16).attr("rx", 3).attr("fill", tone(c, 0)).attr("fill-opacity", 0.85);
      tags.append("text").attr("x", tx + 6).attr("y", y).attr("dy", "0.35em").attr("fill", SURFACE).attr("font-size", 10.5).attr("font-weight", 600).text(name);
    }
    tags.transition().delay(2000).duration(600).attr("opacity", 1);

    // Core: a small orrery of rings and the total.
    for (const [rr, o] of [[r0 * 0.5, 0.12], [r0 * 0.33, 0.2], [r0 * 0.2, 0.3]] as const) g.append("circle").attr("r", rr).attr("fill", "none").attr("stroke", INK).attr("stroke-opacity", o).attr("stroke-dasharray", "1 3");
    g.append("text").attr("text-anchor", "middle").attr("dy", "-0.1em").attr("fill", INK).attr("font-size", 15).attr("font-weight", 600).text(fmt.value(total, unit));
    g.append("text").attr("text-anchor", "middle").attr("dy", "1.4em").attr("fill", INK_3).attr("font-size", 10.5).text(`${leaves.length.toLocaleString()} items · ${tops.length} groups`);

    sel
      .on("mouseenter", function (e: MouseEvent, c) {
        d3.select(this).attr("filter", glow);
        sel.filter((o) => o !== c).attr("opacity", 0.35);
        const trail = c.leaf
          .ancestors()
          .reverse()
          .slice(1)
          .map((n) => esc(n.data.name))
          .join(" <span class='muted'>›</span> ");
        tooltip.show(`<div class="tt-row">${swatch(color(topOf(c.leaf).data.name))}<span>${trail}</span></div><div class="tt-row"><b>${fmt.value(c.leaf.value ?? 0, unit)}</b><span class="muted">${(((c.leaf.value ?? 0) / total) * 100).toFixed(2)}%</span></div>`, e.clientX, e.clientY);
      })
      .on("mouseleave", function () {
        d3.select(this).attr("filter", null);
        sel.attr("opacity", 1);
        tooltip.hide();
      });
    return () => svg.selectAll("*").interrupt();
  },
};
export default view;
