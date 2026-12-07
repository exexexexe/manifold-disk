import * as d3 from "d3";
import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

// One camera for every view: spin, speed, zoom, rotate, tilt and reset from the dock, the
// keyboard or the wheel. 3D views hand over their OrbitControls with ctx.nav.orbit(); plain
// SVG views are wrapped in a zoomable, rotatable group automatically after they render.

export interface Nav {
  /** 3D views: let the dock drive these controls (auto-rotate, zoom, rotate, tilt). */
  orbit(controls: OrbitControls): void;
}

const load = (k: string, d: string) => {
  try {
    return localStorage.getItem("mdisk.nav." + k) ?? d;
  } catch {
    return d;
  }
};
const save = (k: string, v: string) => {
  try {
    localStorage.setItem("mdisk.nav." + k, v);
  } catch {}
};

const SPEEDS = [0.25, 0.5, 1, 2, 4];
/** Live: views may read `navState.spin` (galaxy pauses its spin on hover but respects this). */
export const navState = {
  spin: load("spin", "0") === "1",
  speed: SPEEDS.includes(+load("speed", "1")) ? +load("speed", "1") : 1,
};

interface Target {
  is3d: boolean;
  spinnable: boolean;
  zoom(f: number): void;
  rotate(deg: number): void;
  tilt(deg: number): void;
  /** Returns false when the view must be redrawn to get back home. */
  reset(): boolean;
  apply(): void;
  dispose(): void;
}

function orbitTarget(c: OrbitControls): Target {
  const cam = c.object;
  // Pending moves, eased in a little each frame so buttons and keys glide instead of jump.
  let az = 0, pol = 0, dolly = 0;
  const off = new THREE.Vector3();
  const sph = new THREE.Spherical();
  const takeOver = () => c.dispatchEvent({ type: "start" } as never); // ends a view's fly-in intro
  let raf = 0;
  const step = () => {
    if (az || pol || dolly) {
      const k = 0.16;
      const da = az * k, dp = pol * k, dd = dolly * k;
      az = Math.abs(az - da) < 1e-4 ? 0 : az - da;
      pol = Math.abs(pol - dp) < 1e-4 ? 0 : pol - dp;
      dolly = Math.abs(dolly - dd) < 1e-4 ? 0 : dolly - dd;
      off.copy(cam.position).sub(c.target);
      sph.setFromVector3(off);
      sph.theta += da;
      sph.phi = THREE.MathUtils.clamp(sph.phi + dp, 0.04, Math.PI - 0.04);
      sph.radius = THREE.MathUtils.clamp(sph.radius * Math.exp(-dd), c.minDistance, c.maxDistance);
      cam.position.copy(c.target).add(off.setFromSpherical(sph));
      cam.lookAt(c.target);
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return {
    is3d: true,
    spinnable: true,
    zoom: (f) => (takeOver(), (dolly += Math.log(f))),
    rotate: (deg) => (takeOver(), (az -= THREE.MathUtils.degToRad(deg))),
    tilt: (deg) => (takeOver(), (pol -= THREE.MathUtils.degToRad(deg))),
    reset: () => false,
    apply() {
      c.autoRotate = navState.spin;
      c.autoRotateSpeed = 0.55 * navState.speed;
    },
    dispose: () => cancelAnimationFrame(raf),
  };
}

function svgTarget(svg: SVGSVGElement, cx: number, cy: number, spinnable: boolean): Target {
  const root = document.createElementNS("http://www.w3.org/2000/svg", "g");
  root.setAttribute("class", "nav-root");
  const adopt = (n: Node) => n !== root && n.nodeName !== "defs" && n.nodeName !== "style" && root.appendChild(n);
  [...svg.childNodes].forEach(adopt);
  svg.appendChild(root);
  // Views that append to the svg later (transitions, click-zooms) still land inside the group.
  const mo = new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => n.parentNode === svg && adopt(n))));
  mo.observe(svg, { childList: true });

  let t = d3.zoomIdentity;
  let angle = 0, pending = 0;
  const paint = () => root.setAttribute("transform", `${t} rotate(${angle} ${cx} ${cy})`);
  const sel = d3.select(svg);
  const zoom = d3
    .zoom<SVGSVGElement, unknown>()
    .scaleExtent([0.25, 16])
    .filter((e) => (!e.ctrlKey || e.type === "wheel") && !e.button && !(e.type === "wheel" && (e.shiftKey || e.altKey)))
    .on("zoom", (e) => {
      t = e.transform;
      if (e.sourceEvent) goal = t.k; // wheel, drag or pinch: follow the user
      paint();
    });
  // Button/key zooms aim at a running goal, so quick repeated clicks add up instead of cancelling.
  let goal = 1;
  sel.call(zoom).on("dblclick.zoom", null);
  svg.style.cursor = "grab";
  // Shift (or Alt) + wheel turns the picture.
  const onWheel = (e: WheelEvent) => {
    if (!e.shiftKey && !e.altKey) return;
    e.preventDefault();
    const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    pending += Math.sign(d) * 8;
  };
  svg.addEventListener("wheel", onWheel, { passive: false });

  let raf = 0;
  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    let moved = false;
    if (pending) {
      const d = pending * 0.16;
      pending = Math.abs(pending - d) < 0.01 ? 0 : pending - d;
      angle += d;
      moved = true;
    }
    if (spinnable && navState.spin) {
      angle += 3 * navState.speed * dt;
      moved = true;
    }
    if (moved) paint();
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return {
    is3d: false,
    spinnable,
    zoom(f) {
      goal = Math.max(0.25, Math.min(16, goal * f));
      sel.transition().duration(380).call(zoom.scaleTo, goal, [cx, cy]);
    },
    rotate: (deg) => (pending += deg),
    tilt: () => {},
    reset() {
      pending = -(((angle % 360) + 540) % 360) + 180; // shortest way back to upright
      goal = 1;
      sel.transition().duration(600).call(zoom.transform, d3.zoomIdentity);
      return true;
    },
    apply() {},
    dispose() {
      cancelAnimationFrame(raf);
      mo.disconnect();
      svg.removeEventListener("wheel", onWheel);
      sel.on(".zoom", null);
    },
  };
}

const ICON = {
  spin: `<path d="M19 12a7 7 0 1 1-2.05-4.95M19 4v4h-4" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  out: `<path d="M6 12h12" stroke-width="1.9" stroke-linecap="round"/>`,
  in: `<path d="M6 12h12M12 6v12" stroke-width="1.9" stroke-linecap="round"/>`,
  left: `<path d="M5 12a7 7 0 1 0 2.05-4.95M5 4v4h4" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  right: `<path d="M19 12a7 7 0 1 1-2.05-4.95M19 4v4h-4" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  up: `<path d="M7 14l5-5 5 5" fill="none" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`,
  down: `<path d="M7 10l5 5 5-5" fill="none" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`,
  home: `<path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4" fill="none" stroke-width="1.7" stroke-linecap="round"/><circle cx="12" cy="12" r="2.2" stroke="none"/>`,
};
const svgIcon = (p: string) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor">${p}</svg>`;

/**
 * The dock and its keyboard shortcuts. `redraw` replays a 3D view's fly-in (its home pose).
 * Per render: `begin()` gives the view its ctx.nav, `end()` runs after render returns.
 */
export function createNav(dock: HTMLElement, redraw: () => void) {
  let cur: Target | null = null;
  let orbitControls: OrbitControls | null = null;

  const btn = (id: string, icon: string, title: string, on: () => void) => {
    const b = document.createElement("button");
    b.dataset.k = id;
    b.title = title;
    b.innerHTML = icon;
    b.onclick = on;
    dock.appendChild(b);
    return b;
  };
  const spinB = btn("spin", svgIcon(ICON.spin), "Auto-spin (Space)", () => toggleSpin());
  const speedB = btn("speed", "", "Spin speed ([ and ])", () => setSpeed(1, true));
  btn("out", svgIcon(ICON.out), "Zoom out (−)", () => cur?.zoom(1 / 1.4));
  btn("in", svgIcon(ICON.in), "Zoom in (+)", () => cur?.zoom(1.4));
  btn("left", svgIcon(ICON.left), "Rotate left (Q, or Shift + scroll)", () => cur?.rotate(-30));
  btn("right", svgIcon(ICON.right), "Rotate right (E, or Shift + scroll)", () => cur?.rotate(30));
  const upB = btn("up", svgIcon(ICON.up), "Tilt up (W)", () => cur?.tilt(15));
  const downB = btn("down", svgIcon(ICON.down), "Tilt down (S)", () => cur?.tilt(-15));
  btn("home", svgIcon(ICON.home), "Reset camera (R)", () => reset());

  const paint = () => {
    dock.hidden = !cur;
    if (!cur) return;
    spinB.className = navState.spin && cur.spinnable ? "on" : "";
    spinB.disabled = !cur.spinnable;
    speedB.disabled = !cur.spinnable;
    speedB.textContent = `${navState.speed}×`.replace("0.", ".");
    upB.hidden = downB.hidden = !cur.is3d;
  };
  const toggleSpin = () => {
    navState.spin = !navState.spin;
    save("spin", navState.spin ? "1" : "0");
    cur?.apply();
    paint();
  };
  const setSpeed = (dir: number, wrap = false) => {
    let i = SPEEDS.indexOf(navState.speed) + dir;
    if (wrap) i = (i + SPEEDS.length) % SPEEDS.length;
    navState.speed = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i))];
    save("speed", String(navState.speed));
    cur?.apply();
    paint();
  };
  const reset = () => {
    if (cur && !cur.reset()) redraw();
  };

  window.addEventListener("keydown", (e) => {
    if (!cur || (e.target as HTMLElement).tagName === "INPUT" || e.ctrlKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    const act: Record<string, () => void> = {
      " ": toggleSpin,
      "+": () => cur!.zoom(1.4),
      "=": () => cur!.zoom(1.4),
      "-": () => cur!.zoom(1 / 1.4),
      q: () => cur!.rotate(-30),
      e: () => cur!.rotate(30),
      w: () => cur!.tilt(15),
      s: () => cur!.tilt(-15),
      r: reset,
      "0": reset,
      "[": () => setSpeed(-1),
      "]": () => setSpeed(1),
    };
    if (act[k]) {
      e.preventDefault();
      act[k]();
    }
  });

  return {
    begin(): Nav {
      cur?.dispose();
      cur = null;
      orbitControls = null;
      return { orbit: (c) => (orbitControls = c) };
    },
    /** After render: adopt the view's orbit controls, or wrap its SVG. Canvas-only views get no dock. */
    end(el: HTMLElement, cx: number, cy: number, spinnable: boolean) {
      if (orbitControls) cur = orbitTarget(orbitControls);
      else {
        const svg = el.querySelector(":scope > svg") as SVGSVGElement | null;
        if (svg) cur = svgTarget(svg, cx, cy, spinnable);
      }
      cur?.apply();
      paint();
    },
    stop() {
      cur?.dispose();
      cur = null;
      paint();
    },
  };
}
