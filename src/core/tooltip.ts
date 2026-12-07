import type { Tooltip } from "./types";

export function createTooltip(host: HTMLElement): Tooltip {
  const el = document.createElement("div");
  el.className = "tooltip";
  host.appendChild(el);
  return {
    show(html, x, y) {
      el.innerHTML = html;
      el.classList.add("on");
      const r = host.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      let left = x - r.left + 16;
      let top = y - r.top + 16;
      if (left + w > r.width - 8) left = x - r.left - w - 16;
      if (top + h > r.height - 8) top = y - r.top - h - 16;
      el.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`;
    },
    hide() {
      el.classList.remove("on");
    },
  };
}

export const fmt = {
  num(v: number): string {
    if (!isFinite(v)) return "–";
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(1) + "B";
    if (a >= 1e6) return (v / 1e6).toFixed(1) + "M";
    if (a >= 1e4) return (v / 1e3).toFixed(1) + "k";
    if (a >= 100) return Math.round(v).toLocaleString();
    return (Math.round(v * 10) / 10).toLocaleString();
  },
  bytes(v: number): string {
    const u = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    while (v >= 1024 && i < u.length - 1) {
      v /= 1024;
      i++;
    }
    return (i ? v.toFixed(1) : v) + " " + u[i];
  },
  date(d: Date): string {
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  },
  value(v: number, unit?: string): string {
    if (unit === "bytes") return fmt.bytes(v);
    if (unit === "$") return "$" + fmt.num(v);
    return fmt.num(v) + (unit ? " " + unit : "");
  },
};

export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

export function swatch(color: string): string {
  return `<i class="sw" style="background:${color}"></i>`;
}
