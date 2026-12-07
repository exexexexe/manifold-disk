import * as d3 from "d3";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Hier, ViewPlugin } from "../core/types";
import { colorMap } from "../core/palette";
import { esc, fmt } from "../core/tooltip";
import { HOVER, LINE, makeSpace, spikeStar, starColor, toScreen } from "./_space";

type Node = d3.HierarchyNode<Hier>;

/**
 * Your hierarchy as an atom of light. The root is the nucleus, each top-level category an
 * orbital shell tilted in its own plane, and every item a comet riding that shell with a tail.
 * Bigger items glow brighter; inner shells spin faster, like planets.
 */
const view: ViewPlugin<"hierarchy"> = {
  id: "orbitals",
  name: "Orbitals",
  blurb: "Your hierarchy as an atom of light. The total is the nucleus, each top-level category is a tilted orbit, and every item is a comet riding it with a glowing tail, sized by its value. Inner orbits spin faster. Drag to orbit, scroll to zoom, and hover a comet to read it.",
  accepts: "hierarchy",
  render(data, el, { width, height, tooltip, inset, nav }) {
    const S = makeSpace(el, width, height, 5, 40);
    const { rand, gauss, scene, camera, renderer, points, lines, disposables, mouse, client } = S;
    const unit = data.unit;
    const root = d3.hierarchy(data).sum((d) => (d.children?.length ? 0 : d.value ?? 0));
    const shellsAll = (root.children ?? [root]).slice().sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const shells = shellsAll.slice(0, 12);
    const color = colorMap(shells.map((s) => s.data.name));
    const lineC = new THREE.Color(LINE);

    // ── Shell geometry: radius grows outward, each in its own tilted plane.
    const R_IN = 110;
    const GAP = Math.max(34, Math.min(62, 560 / shells.length));
    const atom = new THREE.Group();
    scene.add(atom);
    type Shell = { node: Node; r: number; e: number; q: THREE.Quaternion; w: number; frame: THREE.Group; color: THREE.Color };
    const shellInfo: Shell[] = shells.map((node, k) => {
      const r = R_IN + k * GAP;
      const tilt = new THREE.Euler((gauss() * 0.5) + (k % 2 ? 0.35 : -0.25), rand() * Math.PI * 2, gauss() * 0.35);
      const q = new THREE.Quaternion().setFromEuler(tilt);
      const frame = new THREE.Group();
      frame.quaternion.copy(q);
      atom.add(frame);
      return { node, r, e: 0.06 + rand() * 0.12, q, w: 0.5 * Math.pow(R_IN / r, 1.5), frame, color: new THREE.Color(color(node.data.name)) };
    });
    const ellipse = (sh: Shell, a: number, out = 0) => new THREE.Vector3(Math.cos(a) * (sh.r + out), 0, Math.sin(a) * (sh.r + out) * (1 - sh.e));

    // ── Orbit paths: a fine dotted ring plus a faint solid ring
    shellInfo.forEach((sh) => {
      const P: number[] = [];
      const C: number[] = [];
      const seg = 360;
      const c = sh.color.clone().lerp(lineC, 0.5);
      for (let s = 0; s < seg; s++) {
        const p0 = ellipse(sh, (s / seg) * Math.PI * 2);
        const p1 = ellipse(sh, ((s + 1) / seg) * Math.PI * 2);
        P.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
        C.push(c.r * 0.32, c.g * 0.32, c.b * 0.32, c.r * 0.32, c.g * 0.32, c.b * 0.32);
      }
      // tick marks like an instrument dial
      for (let t = 0; t < 48; t++) {
        const a = (t / 48) * Math.PI * 2;
        const p0 = ellipse(sh, a, -3);
        const p1 = ellipse(sh, a, t % 4 === 0 ? 7 : 3);
        P.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
        C.push(c.r * 0.3, c.g * 0.3, c.b * 0.3, c.r * 0.3, c.g * 0.3, c.b * 0.3);
      }
      sh.frame.add(lines(P, C, 0.9));
      // electron cloud: dust in a soft torus around the orbit
      const DP: number[] = [];
      const DC: number[] = [];
      const n = 3200;
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const p = ellipse(sh, a, gauss() * 7);
        p.y += gauss() * 5;
        DP.push(p.x, p.y, p.z);
        const k = 0.12 + rand() ** 3 * 0.6;
        const cc = c.clone().lerp(new THREE.Color(starColor(rand())), 0.5).multiplyScalar(k);
        DC.push(cc.r, cc.g, cc.b);
      }
      sh.frame.add(points(DP, DC, 4, 0.9));
    });

    // ── Comets: every leaf under a shell, grouped by its parent so siblings fly in formation.
    type Comet = { leaf: Node; sh: Shell; a0: number; size: number; bright: number };
    const comets: Comet[] = [];
    const vmax = d3.max(shells, (s) => d3.max(s.leaves(), (l) => l.value ?? 0)) || 1;
    for (const sh of shellInfo) {
      let leaves = sh.node.leaves().filter((l) => (l.value ?? 0) > 0);
      if (leaves.length > 220) leaves = leaves.sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, 220);
      const byParent = d3.groups(leaves, (l) => l.parent?.data.name ?? "");
      const total = leaves.length + byParent.length * 2.5;
      let slot = rand() * total;
      for (const [, ls] of byParent) {
        for (const leaf of ls) {
          const t = Math.log1p(leaf.value ?? 0) / Math.log1p(vmax);
          comets.push({ leaf, sh, a0: (slot / total) * Math.PI * 2, size: 8 + t ** 2 * 40, bright: 0.35 + t ** 2 * 0.9 });
          slot += 1;
        }
        slot += 2.5;
      }
    }
    const CN = comets.length;
    const TAIL = 30;
    // heads
    const headGeo = new THREE.BufferGeometry();
    const headPos = new Float32Array(CN * 3);
    {
      const C = new Float32Array(CN * 3);
      const Z = new Float32Array(CN);
      comets.forEach((c, i) => {
        const col = c.sh.color.clone().lerp(new THREE.Color(starColor(0.7)), 0.45).multiplyScalar(c.bright);
        C.set([col.r, col.g, col.b], i * 3);
        Z[i] = c.size;
      });
      headGeo.setAttribute("position", new THREE.BufferAttribute(headPos, 3));
      headGeo.setAttribute("color", new THREE.BufferAttribute(C, 3));
      headGeo.setAttribute("size", new THREE.BufferAttribute(Z, 1));
    }
    const headMat = new THREE.ShaderMaterial({
      uniforms: { map: { value: S.dot }, hover: { value: -1 }, scale: { value: height / 2 } },
      vertexShader: `attribute float size; varying vec3 vC; varying float vH; uniform float hover; uniform float scale;
        void main(){ vC = color; vH = float(gl_VertexID) == hover ? 1.0 : 0.0; vec4 mv = modelViewMatrix * vec4(position,1.0);
        gl_PointSize = size * (1.0 + vH * 0.8) * (scale / -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying vec3 vC; varying float vH;
        void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(mix(vC, vec3(1.0), t.r*t.r*0.65 + vH*0.3) * (1.0 + vH), t.a); }`,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    disposables.push(headGeo, headMat);
    const heads = new THREE.Points(headGeo, headMat);
    heads.frustumCulled = false;
    atom.add(heads);
    // tails: line strips trailing behind each head, fading out
    const tailGeo = new THREE.BufferGeometry();
    const tailPos = new Float32Array(CN * TAIL * 6);
    {
      const C = new Float32Array(CN * TAIL * 6);
      comets.forEach((c, i) => {
        const col = c.sh.color.clone().lerp(lineC, 0.3).multiplyScalar(c.bright);
        for (let k = 0; k < TAIL; k++) {
          const f0 = (1 - k / TAIL) ** 2;
          const f1 = (1 - (k + 1) / TAIL) ** 2;
          C.set([col.r * f0, col.g * f0, col.b * f0, col.r * f1, col.g * f1, col.b * f1], (i * TAIL + k) * 6);
        }
      });
      tailGeo.setAttribute("position", new THREE.BufferAttribute(tailPos, 3));
      tailGeo.setAttribute("color", new THREE.BufferAttribute(C, 3));
    }
    const tailMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    disposables.push(tailGeo, tailMat);
    const tails = new THREE.LineSegments(tailGeo, tailMat);
    tails.frustumCulled = false;
    atom.add(tails);

    // ── Nucleus: a dense ball of hot particles with diffraction spikes
    {
      const n = 2600;
      const P: number[] = [];
      const C: number[] = [];
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3(gauss(), gauss(), gauss()).multiplyScalar(14 * Math.abs(gauss()) ** 0.7);
        P.push(v.x, v.y, v.z);
        const c = new THREE.Color(starColor(0.6 + rand() * 0.4)).multiplyScalar(0.25 + rand() ** 3 * 0.7);
        C.push(c.r, c.g, c.b);
      }
      atom.add(points(P, C, 6, 0.9));
      const spike = spikeStar();
      disposables.push(spike);
      const c = new THREE.Color(starColor(0.85));
      atom.add(points([0, 0, 0], [c.r, c.g, c.b], 80, 0.85, spike));
      // inner rings around the nucleus
      const RP: number[] = [];
      const RC: number[] = [];
      for (const [rr, k] of [[30, 0.35], [44, 0.18]] as const) {
        for (let s = 0; s < 120; s++) {
          if (s % 6 === 5) continue;
          const a0 = (s / 120) * Math.PI * 2;
          const a1 = ((s + 1) / 120) * Math.PI * 2;
          RP.push(Math.cos(a0) * rr, 0, Math.sin(a0) * rr, Math.cos(a1) * rr, 0, Math.sin(a1) * rr);
          RC.push(lineC.r * k, lineC.g * k, lineC.b * k, lineC.r * k, lineC.g * k, lineC.b * k);
        }
      }
      const nucRings = lines(RP, RC, 0.9);
      nucRings.name = "nucRings";
      atom.add(nucRings);
    }

    // ── Labels: shell names ride a marker at the orbit's rightmost visible point
    const layer = document.createElement("div");
    layer.className = "helix-labels";
    el.appendChild(layer);
    const labels = shellInfo.map((sh) => {
      const div = document.createElement("div");
      div.className = "globe-label";
      div.innerHTML = `<i style="background:${color(sh.node.data.name)}"></i><span>${esc(sh.node.data.name)}</span><small>${fmt.value(sh.node.value ?? 0, unit)}</small>`;
      layer.appendChild(div);
      return div;
    });
    const core = document.createElement("div");
    core.className = "orb-core";
    core.innerHTML = `<b>${fmt.value(root.value ?? 0, unit)}</b><span>${esc(data.name)}</span>`;
    layer.appendChild(core);
    const hud = document.createElement("div");
    hud.className = "helix-hud";
    hud.innerHTML = `${CN.toLocaleString()} comets · ${shells.length} orbits${shellsAll.length > shells.length ? ` (of ${shellsAll.length})` : ""}`;
    el.appendChild(hud);

    // ── Camera
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    nav.orbit(controls);
    controls.dampingFactor = 0.06;
    controls.minDistance = 60;
    controls.maxDistance = 9000;
    const outer = R_IN + (shells.length - 1) * GAP + 30;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(20));
    const avail = height - inset.top - inset.bottom;
    const dist = Math.max((outer * 1.05) / tanHalf / Math.min(1, width / height), ((outer * 0.95) / tanHalf) * (height / avail));
    const worldPerPx = (2 * dist * tanHalf) / height;
    controls.target.set(0, ((inset.bottom - inset.top) / 2) * worldPerPx, 0);
    const end = new THREE.Vector3(dist * 0.18, dist * 0.42, dist * 0.9).add(controls.target);
    const start = new THREE.Vector3(0, dist * 2.2, dist * 0.15);
    camera.position.copy(start);
    let intro = true;
    controls.addEventListener("start", () => (intro = false));

    const ray = new THREE.Raycaster();
    ray.params.Points.threshold = 6;
    const t0 = performance.now();
    let raf = 0;
    let last = -1;
    const v = new THREE.Vector3();
    const loop = (now: number) => {
      const s = (now - t0) / 1000;
      if (intro) {
        const k = Math.min(1, s / 6);
        camera.position.lerpVectors(start, end, d3.easeCubicInOut(k));
        if (k >= 1) intro = false;
      }
      atom.rotation.y = s * 0.02;
      const nr = atom.getObjectByName("nucRings");
      if (nr) nr.rotation.set(s * 0.3, s * 0.5, 0);
      // move comets (positions in atom space, through each shell's tilt)
      comets.forEach((c, i) => {
        const a = c.a0 + s * c.sh.w;
        v.copy(ellipse(c.sh, a)).applyQuaternion(c.sh.q);
        headPos.set([v.x, v.y, v.z], i * 3);
        const trail = 0.014 + 0.018 * (c.size / 48);
        let px = v.x, py = v.y, pz = v.z;
        for (let k = 0; k < TAIL; k++) {
          v.copy(ellipse(c.sh, a - (k + 1) * trail)).applyQuaternion(c.sh.q);
          tailPos.set([px, py, pz, v.x, v.y, v.z], (i * TAIL + k) * 6);
          px = v.x;
          py = v.y;
          pz = v.z;
        }
      });
      headGeo.attributes.position.needsUpdate = true;
      tailGeo.attributes.position.needsUpdate = true;
      headGeo.computeBoundingSphere();
      controls.update();

      ray.setFromCamera(mouse, camera);
      const hit = ray.intersectObject(heads)[0];
      const hi = hit ? hit.index! : -1;
      if (hi !== last) {
        last = hi;
        headMat.uniforms.hover.value = hi;
        renderer.domElement.style.cursor = hi < 0 ? "grab" : "pointer";
      }
      if (hi >= 0) {
        const c = comets[hi];
        const path = c.leaf.ancestors().reverse().slice(1).map((n) => esc(n.data.name));
        tooltip.show(`<b>${path[path.length - 1]}</b><div class="tt-row muted">${path.slice(0, -1).join(" › ")}</div><div class="tt-row">value<span class="tt-v">${fmt.value(c.leaf.value ?? 0, unit)}</span></div>`, client.x, client.y);
      } else tooltip.hide();

      // labels at each orbit's screen-rightmost point; hide if crowding the one above
      const fade = intro ? Math.min(1, Math.max(0, s - 4) / 1.5) : 1;
      const placed: { y: number; x: number }[] = [];
      shellInfo.forEach((sh, k) => {
        let best = { x: -Infinity, y: 0, front: false };
        for (let t = 0; t < 32; t++) {
          v.copy(ellipse(sh, (t / 32) * Math.PI * 2, 10)).applyQuaternion(sh.q).applyEuler(atom.rotation);
          const p = toScreen(v, camera, width, height);
          if (p.front && p.x > best.x) best = p;
        }
        const clash = placed.some((q) => Math.abs(q.y - best.y) < 16 && Math.abs(q.x - best.x) < 220);
        const show = best.front && !clash && best.x < width - 40;
        if (show) placed.push(best);
        labels[k].style.opacity = show ? String(fade) : "0";
        labels[k].style.transform = `translate(${best.x}px, ${best.y}px)`;
      });
      const cp = toScreen(new THREE.Vector3(0, 0, 0), camera, width, height);
      core.style.transform = `translate(${cp.x}px, ${cp.y + 46}px) translate(-50%, 0)`;
      core.style.opacity = String(fade);

      S.setTime(s);
      S.composer.render();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      controls.dispose();
      S.dispose();
    };
  },
};
export default view;
