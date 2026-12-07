import * as d3 from "d3";
import { theme } from "./theme";

// The deep-space backdrop behind every 2D view: a still star field with a faint Milky Way
// band, matching the 3D views' sky. The 3D views paint their own sky over it.

export function paintSky(cnv: HTMLCanvasElement) {
  const t = theme();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = cnv.clientWidth;
  const h = cnv.clientHeight;
  cnv.width = Math.round(w * dpr);
  cnv.height = Math.round(h * dpr);
  const g = cnv.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = t.sky;
  g.fillRect(0, 0, w, h);

  const rand = d3.randomLcg(7);
  const gauss = d3.randomNormal.source(rand)(0, 1);
  const temp = d3
    .scaleLinear<string>()
    .domain(d3.range(t.starTemps.length).map((i) => i / (t.starTemps.length - 1)))
    .range(t.starTemps);

  // Milky Way: a soft diagonal haze made of many very faint blobs.
  const ang = -0.42;
  const cx = w * 0.55;
  const cy = h * 0.5;
  const along = (s: number, off: number) => [cx + Math.cos(ang) * s - Math.sin(ang) * off, cy + Math.sin(ang) * s + Math.cos(ang) * off];
  const span = Math.hypot(w, h);
  g.globalCompositeOperation = "lighter";
  for (let i = 0; i < 260; i++) {
    const [x, y] = along((rand() - 0.5) * span, gauss() * h * 0.09);
    const r = 40 + rand() * 120;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const c = d3.color(temp(0.35 + rand() * 0.4))!;
    c.opacity = 0.012 + rand() * 0.012;
    grad.addColorStop(0, c.formatRgb());
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Stars: most are pinpricks, a few are bright with a soft halo; denser along the band.
  const n = Math.round((w * h) / 420);
  for (let i = 0; i < n; i++) {
    let x: number, y: number;
    if (i % 3 === 0) [x, y] = along((rand() - 0.5) * span, gauss() * h * 0.12);
    else (x = rand() * w), (y = rand() * h);
    const m = rand() ** 7;
    const c = d3.color(temp(rand() ** 0.9))!;
    c.opacity = 0.12 + m * 0.7;
    g.fillStyle = c.formatRgb();
    const r = 0.3 + m * 0.75;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    if (m > 0.6) {
      const halo = g.createRadialGradient(x, y, 0, x, y, r * 7);
      c.opacity = 0.12;
      halo.addColorStop(0, c.formatRgb());
      halo.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = halo;
      g.fillRect(x - r * 7, y - r * 7, r * 14, r * 14);
    }
  }
  g.globalCompositeOperation = "source-over";
}
