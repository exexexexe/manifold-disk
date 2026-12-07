import * as d3 from "d3";
import * as THREE from "three";
import { onTheme } from "../core/theme";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Nav } from "../core/nav";

// Shared look for the "real space" views (helix, vessel): monochrome stellar colors,
// soft star sprites, a deep star field, gentle bloom, vignette and grain.

// Live bindings, reassigned when the theme changes (views re-render on change).
/** Star color by temperature: 0 = faint/cool, 1 = bright/hot. */
export let starColor: (t: number) => string = () => "#fff";
export let SKY = "";
/** Thread / line tint */
export let LINE = "";
/** Hover highlight for traced links */
export let HOVER = "";
onTheme((t) => {
  const s = d3
    .scaleLinear<string>()
    .domain(d3.range(t.starTemps.length).map((i) => i / (t.starTemps.length - 1)))
    .range(t.starTemps)
    .interpolate(d3.interpolateRgb);
  starColor = (x) => s(x);
  SKY = t.sky;
  LINE = t.line;
  HOVER = t.hover;
});

export function softDot(): THREE.Texture {
  const s = 64;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.12, "rgba(255,255,255,0.85)");
  grad.addColorStop(0.3, "rgba(255,255,255,0.22)");
  grad.addColorStop(0.6, "rgba(255,255,255,0.04)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Bright star with four diffraction spikes, like a reflector telescope image. */
export function spikeStar(): THREE.Texture {
  const s = 256;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const g = c.getContext("2d")!;
  const m = s / 2;
  const core = g.createRadialGradient(m, m, 0, m, m, m * 0.35);
  core.addColorStop(0, "rgba(255,255,255,1)");
  core.addColorStop(0.15, "rgba(255,255,255,0.6)");
  core.addColorStop(0.5, "rgba(255,255,255,0.08)");
  core.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = core;
  g.fillRect(0, 0, s, s);
  g.globalCompositeOperation = "lighter";
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const grad = g.createLinearGradient(m - dx * m, m - dy * m, m + dx * m, m + dy * m);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(0.5, "rgba(255,255,255,0.75)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    if (dx) g.fillRect(0, m - 0.8, s, 1.6);
    else g.fillRect(m - 0.8, 0, 1.6, s);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const VignetteGrain = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time; varying vec2 vUv;
    float rand(vec2 c) { return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float d = distance(vUv, vec2(0.5));
      c.rgb *= mix(1.0, 0.35, smoothstep(0.35, 0.85, d));
      c.rgb += (rand(vUv * 1000.0 + time) - 0.5) * 0.012;
      gl_FragColor = c;
    }`,
};

/** Render -> subtle bloom -> vignette + grain -> output. Call `setTime` each frame for animated grain. */
export function spaceComposer(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, width: number, height: number) {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.55, 0.45, 0.22);
  composer.addPass(bloom);
  const vg = new ShaderPass(VignetteGrain);
  composer.addPass(vg);
  composer.addPass(new OutputPass());
  return { composer, bloom, setTime: (s: number) => (vg.uniforms.time.value = s) };
}

/** Distant star field with a faint Milky Way band: positions and colors for a Points cloud. */
export function skyField(rand: () => number, gauss: () => number, n = 22000) {
  const P = new Float32Array(n * 3);
  const C = new Float32Array(n * 3);
  const band = new THREE.Vector3(0.3, 1, 0.25).normalize();
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3(gauss(), gauss(), gauss()).normalize();
    if (i % 5 < 2) v.sub(band.clone().multiplyScalar(v.dot(band) * (0.85 + rand() * 0.15))).normalize(); // squash into band
    v.multiplyScalar(7000 + rand() * 3000);
    P.set([v.x, v.y, v.z], i * 3);
    const c = new THREE.Color(starColor(rand() ** 0.9));
    const b = 0.12 + rand() ** 6 * 0.9;
    C.set([c.r * b, c.g * b, c.b * b], i * 3);
  }
  return { P, C };
}

/** Bright data stars: per-point size, slow twinkle, and one hovered index drawn larger. */
export function starMaterial(map: THREE.Texture, height: number) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, time: { value: 0 }, hover: { value: -1 }, scale: { value: height / 2 } },
    vertexShader: `
      attribute float size; varying vec3 vColor; varying float vHot; uniform float time; uniform float hover; uniform float scale;
      void main() {
        vColor = color;
        vHot = float(gl_VertexID) == hover ? 1.0 : 0.0;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float twinkle = 1.0 + 0.1 * sin(time * 1.7 + position.x * 0.13 + position.y);
        gl_PointSize = size * twinkle * (1.0 + vHot) * (scale / -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D map; varying vec3 vColor; varying float vHot;
      void main() {
        vec4 t = texture2D(map, gl_PointCoord);
        gl_FragColor = vec4(mix(vColor, vec3(1.0), t.r * t.r * 0.6 + vHot * 0.3) * (1.0 + vHot), t.a);
      }`,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Everything a 3D space view needs: renderer, scene with sky, camera, orbit controls, the post
 * chain, and small helpers that register their GPU objects for disposal.
 */
export function makeSpace(el: HTMLElement, width: number, height: number, seed = 1, fov = 38) {
  const rand = d3.randomLcg(seed);
  const gauss = d3.randomNormal.source(rand)(0, 1);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  const camera = new THREE.PerspectiveCamera(fov, width / height, 1, 30000);
  const dot = softDot();
  const disposables: { dispose(): void }[] = [dot];
  const points = (P: ArrayLike<number>, C: ArrayLike<number>, size: number, opacity: number, map = dot, attenuate = true) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P as number[], 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(C as number[], 3));
    const m = new THREE.PointsMaterial({ size, map, vertexColors: true, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: attenuate });
    disposables.push(g, m);
    return new THREE.Points(g, m);
  };
  const lines = (P: ArrayLike<number>, C: ArrayLike<number>, opacity: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P as number[], 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(C as number[], 3));
    const m = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
    disposables.push(g, m);
    return new THREE.LineSegments(g, m);
  };
  {
    const { P, C } = skyField(rand, gauss);
    scene.add(points(P, C, 2.0, 1, dot, false));
  }
  const { composer, bloom, setTime } = spaceComposer(renderer, scene, camera, width, height);
  disposables.push(composer);
  // Mouse in NDC (9,9 = outside) plus client coords for the tooltip.
  const mouse = new THREE.Vector2(9, 9);
  const client = { x: 0, y: 0 };
  const onMove = (e: MouseEvent) => {
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    client.x = e.clientX;
    client.y = e.clientY;
  };
  const onLeave = () => mouse.set(9, 9);
  renderer.domElement.addEventListener("mousemove", onMove);
  renderer.domElement.addEventListener("mouseleave", onLeave);
  const dispose = () => {
    renderer.domElement.removeEventListener("mousemove", onMove);
    renderer.domElement.removeEventListener("mouseleave", onLeave);
    disposables.forEach((d) => d.dispose());
    renderer.dispose();
  };
  return { rand, gauss, renderer, scene, camera, composer, bloom, setTime, dot, disposables, points, lines, mouse, client, dispose };
}

/** World point -> CSS pixels; `front` is false when it's behind the camera. */
export function toScreen(v: THREE.Vector3, camera: THREE.Camera, width: number, height: number) {
  const p = v.clone().project(camera);
  return { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height, front: p.z < 1 };
}

/**
 * Orbit camera framed on a sphere of `radius` inside the safe area, handed to the nav dock, with
 * a fly-in from `from` (a direction, scaled by the fit distance). Call `tick(seconds)` every frame;
 * it returns true while the intro is still playing.
 */
export function flyCamera(
  camera: THREE.PerspectiveCamera,
  renderer: THREE.WebGLRenderer,
  nav: Nav,
  o: { radius: number; lift?: number; width: number; height: number; inset: { top: number; bottom: number }; to: THREE.Vector3; from: THREE.Vector3; secs?: number },
) {
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  nav.orbit(controls);
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const avail = o.height - o.inset.top - o.inset.bottom;
  const dist = Math.max(o.radius / tanHalf / Math.min(1, o.width / o.height), (o.radius / tanHalf) * (o.height / avail));
  controls.minDistance = o.radius * 0.15;
  controls.maxDistance = dist * 6;
  const worldPerPx = (2 * dist * tanHalf) / o.height;
  controls.target.set(0, ((o.inset.bottom - o.inset.top) / 2) * worldPerPx + (o.lift ?? 0), 0);
  const end = o.to.clone().normalize().multiplyScalar(dist).add(controls.target);
  const start = o.from.clone().multiplyScalar(dist).add(controls.target);
  camera.position.copy(start);
  let intro = true;
  controls.addEventListener("start", () => (intro = false));
  const secs = o.secs ?? 5;
  return {
    controls,
    dist,
    tick(s: number) {
      if (intro) {
        const k = Math.min(1, s / secs);
        camera.position.lerpVectors(start, end, d3.easeCubicInOut(k));
        if (k >= 1) intro = false;
      }
      controls.update();
      return intro;
    },
  };
}
