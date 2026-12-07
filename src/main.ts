import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/700.css";
import "./style.css";
import "./disk.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { Hier, ViewPlugin } from "./core/types";
import { createTooltip, esc, fmt } from "./core/tooltip";
import { THEMES, savedThemeId, setTheme, theme } from "./core/theme";
import { paintSky } from "./core/sky";
import { createNav } from "./core/nav";
import { CATEGORICAL, OTHER } from "./core/palette";
import treemap from "./views/treemap";
import sunburst from "./views/sunburst";
import circlePack from "./views/circle-pack";
import radialTree from "./views/radial-tree";
import coralRing from "./views/coral-ring";
import orbitals from "./views/orbitals";

// ── Backend types (see src-tauri/src) ──
interface Summary { path: string; size: number; files: number; dirs: number; denied: number; ms: number; cancelled: boolean; disk_total: number; disk_free: number }
interface Entry { name: string; path: string; size: number; files: number; dirs: number; kind: "dir" | "file"; denied: boolean }
interface Listing { entries: Entry[]; rest_count: number; rest_size: number }
interface Ext { ext: string; bytes: number; count: number }
interface Drive { path: string; label: string; total: number; free: number }
interface Progress { files: number; dirs: number; bytes: number; current: string; ms: number }
type DiskHier = Hier & { path: string; kind: "dir" | "file" | "other"; files: number; dirs: number };

// Each view gets as many marks as it can draw well; the backend opens the biggest folders first.
const VIEWS: { v: ViewPlugin<"hierarchy">; budget: number; blurb: string }[] = [
  { v: treemap, budget: 2600, blurb: "Every file is a tile sized by bytes, nested in its folders. Big files jump out; fine texture means many small ones." },
  { v: sunburst, budget: 1400, blurb: "Folders as rings from the centre out. Click a ring to zoom into it, click the centre to go back." },
  { v: circlePack, budget: 1800, blurb: "Folders as bubbles holding their contents. Click a bubble to zoom in." },
  { v: coralRing, budget: 1600, blurb: "Top folders around a ring, their contents growing outward like coral. Longer branches are deeper paths." },
  { v: radialTree, budget: 500, blurb: "The folder tree as branches. Dot size is bytes." },
  { v: orbitals, budget: 700, blurb: "Top folders as orbits, their biggest items as comets circling the core." },
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const app = $("app");
const stage = $("stage");
const canvasEl = $("canvas");
const sky = $<HTMLCanvasElement>("sky");
const tooltip = createTooltip(stage);
const nav = createNav($("nav"), () => draw());

let summary: Summary | null = null;
let focus = "";
let hier: DiskHier | null = null;
let current = VIEWS[0];
let cleanup: (() => void) | null = null;
let drives: Drive[] = [];
let scanning = false;

try {
  current = VIEWS.find((x) => x.v.id === localStorage.getItem("mdisk.view")) ?? VIEWS[0];
} catch {}

// ── Paths ──
const isRoot = (p: string) => !!summary && p === summary.path;
function parentOf(p: string): string | null {
  if (!summary || isRoot(p)) return null;
  const i = p.replace(/\\$/, "").lastIndexOf("\\");
  const up = p.slice(0, i);
  return up.length < summary.path.replace(/\\$/, "").length ? summary.path : /^[A-Za-z]:$/.test(up) ? up + "\\" : up;
}
const baseName = (p: string) => p.replace(/\\$/, "").split("\\").pop() || p;

// ── Small UI pieces ──
function toast(msg: string, ms = 3400) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  app.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T | undefined> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    toast(String(e), 5000);
  }
}
const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);
const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

const ICON_DIR = `<svg viewBox="0 0 24 24" width="15" height="15"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="currentColor" opacity=".85"/></svg>`;
const ICON_FILE = `<svg viewBox="0 0 24 24" width="15" height="15"><path d="M6 3h8l4 4v14H6z M14 3v4h4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`;

// ── Theme ──
function applyTheme(id: string) {
  setTheme(id);
  const t = theme();
  const s = document.documentElement.style;
  const rgb = (c: string) => {
    const n = parseInt(c.slice(1), 16);
    return `${n >> 16}, ${(n >> 8) & 255}, ${n & 255}`;
  };
  s.setProperty("--surface", t.sky);
  s.setProperty("--ink", t.ink);
  s.setProperty("--ink-2", t.ink2);
  s.setProperty("--ink-3", t.ink3);
  s.setProperty("--accent", t.accent);
  s.setProperty("--accent-2", t.accent2);
  s.setProperty("--accent-rgb", rgb(t.accent));
  s.setProperty("--line-rgb", rgb(t.line));
  document.documentElement.dataset.theme = t.id;
  const el = $("theme");
  el.innerHTML = "";
  for (const th of THEMES) {
    const b = document.createElement("button");
    b.className = th.id === t.id ? "on" : "";
    b.innerHTML = `<i style="background:radial-gradient(circle at 35% 35%, ${th.starTemps[5]}, ${th.accent} 55%, ${th.sky})"></i>${th.name}`;
    b.onclick = () => {
      applyTheme(th.id);
      renderSide(lastList, lastTypes);
      draw();
    };
    el.appendChild(b);
  }
  paintSky(sky);
}

// ── Drives: chips in the top bar, cards on the welcome screen ──
function driveBar(d: Drive) {
  const used = d.total - d.free;
  return `<div class="meter"><i style="width:${pct(used, d.total).toFixed(1)}%"></i></div>`;
}
function renderDrives() {
  const bar = $("drives");
  bar.innerHTML = "";
  for (const d of drives) {
    const b = document.createElement("button");
    b.className = "chip" + (summary && summary.path.toUpperCase() === d.path.toUpperCase() ? " on" : "");
    b.textContent = d.path.slice(0, 2) + (d.label ? ` ${d.label}` : "");
    b.title = `${fmt.bytes(d.total - d.free)} used of ${fmt.bytes(d.total)}. Click to scan.`;
    b.onclick = () => startScan(d.path);
    bar.appendChild(b);
  }
}
function renderWelcome() {
  const w = $("welcome");
  w.hidden = false;
  w.innerHTML = `<h2>What's filling your disk?</h2><p>Pick a drive to scan, or any folder. Nothing is changed until you say so; deleted items go to the Recycle Bin.</p><div class="drive-cards"></div>`;
  const cards = w.querySelector(".drive-cards")!;
  for (const d of drives) {
    const b = document.createElement("button");
    b.className = "drive-card";
    b.innerHTML = `<b>${esc(d.path.slice(0, 2))}</b><span>${esc(d.label || "Local disk")}</span>${driveBar(d)}<small>${fmt.bytes(d.free)} free of ${fmt.bytes(d.total)}</small>`;
    b.onclick = () => startScan(d.path);
    cards.appendChild(b);
  }
  const f = document.createElement("button");
  f.className = "drive-card folder";
  f.innerHTML = `${ICON_DIR}<span>Scan a folder…</span>`;
  f.onclick = pickFolder;
  cards.appendChild(f);
}

async function pickFolder() {
  const p = await openDialog({ directory: true, multiple: false, title: "Scan which folder?" });
  if (typeof p === "string") startScan(p);
}

// ── Scanning ──
async function startScan(path: string) {
  if (scanning) return;
  scanning = true;
  closeMenu();
  $("welcome").hidden = true;
  const box = $("scanning");
  box.hidden = false;
  box.innerHTML = `<h2>Scanning <span>${esc(path)}</span></h2>
    <div class="stats"><div><b id="p-bytes">0 B</b><small>found</small></div><div><b id="p-files">0</b><small>files</small></div><div><b id="p-dirs">0</b><small>folders</small></div><div><b id="p-time">0s</b><small>elapsed</small></div></div>
    <p class="cur" id="p-cur"></p><button class="btn" id="p-cancel">Stop and show what's found</button>`;
  $("p-cancel").onclick = () => invoke("cancel_scan");
  const un = await listen<Progress>("scan-progress", ({ payload: p }) => {
    $("p-bytes").textContent = fmt.bytes(p.bytes);
    $("p-files").textContent = p.files.toLocaleString();
    $("p-dirs").textContent = p.dirs.toLocaleString();
    $("p-time").textContent = (p.ms / 1000).toFixed(p.ms < 10000 ? 1 : 0) + "s";
    $("p-cur").textContent = p.current;
  });
  const s = await call<Summary>("scan", { path });
  un();
  scanning = false;
  box.hidden = true;
  if (!s) {
    if (!summary) renderWelcome();
    return;
  }
  summary = s;
  if (s.cancelled) toast("Stopped early: sizes only cover what was scanned so far.", 5000);
  renderDrives();
  go(s.path);
}

// ── Focus: the folder every panel and the view show ──
let lastList: Listing | null = null;
let lastTypes: Ext[] = [];
async function go(path: string) {
  focus = path;
  closeMenu();
  const [h, list, types] = await Promise.all([
    call<DiskHier>("hier", { path, budget: current.budget }),
    call<Listing>("list", { path }),
    call<Ext[]>("extensions", { path }),
  ]);
  if (!h) return;
  hier = h;
  renderSide(list ?? null, types ?? []);
  draw();
}

function renderSide(list: Listing | null, types: Ext[]) {
  lastList = list;
  lastTypes = types;
  $("side").classList.toggle("has", !!summary);
  if (!summary || !hier) return;
  const s = summary;
  const used = s.disk_total - s.disk_free;
  $("sum").innerHTML = `
    <div class="sum-top"><b>${fmt.bytes(s.size)}</b><span>in ${esc(s.path)}</span></div>
    <div class="meter big" title="Disk: scanned / other used / free">
      <i style="width:${pct(s.size, s.disk_total).toFixed(2)}%"></i><u style="width:${pct(Math.max(0, used - s.size), s.disk_total).toFixed(2)}%"></u>
    </div>
    <div class="sum-line">${fmt.bytes(s.disk_free)} free of ${fmt.bytes(s.disk_total)} · ${plural(s.files, "file")} · ${plural(s.dirs, "folder")} · ${(s.ms / 1000).toFixed(1)}s</div>
    ${s.denied ? `<div class="sum-line warn" title="Folders Windows wouldn't let us read. Run as administrator to include them.">${plural(s.denied, "folder")} couldn't be read</div>` : ""}`;

  // Breadcrumbs from the scanned root down to the focus.
  const crumbs = $("crumbs");
  crumbs.innerHTML = "";
  const chain: string[] = [];
  for (let p: string | null = focus; p; p = parentOf(p)) chain.unshift(p);
  chain.forEach((p, i) => {
    const b = document.createElement("button");
    b.textContent = i === 0 ? s.path : baseName(p);
    b.className = i === chain.length - 1 ? "on" : "";
    b.onclick = () => go(p);
    crumbs.appendChild(b);
  });

  const total = (list?.entries.reduce((a, e) => a + e.size, 0) ?? 0) + (list?.rest_size ?? 0);
  const el = $("list");
  el.innerHTML = "";
  for (const e of list?.entries ?? []) {
    const r = document.createElement("button");
    r.className = "row " + e.kind;
    const meta = e.kind === "dir" ? (e.denied ? "no access" : `${e.files.toLocaleString()} files`) : "";
    r.innerHTML = `<span class="ic">${e.kind === "dir" ? ICON_DIR : ICON_FILE}</span><span class="nm" title="${esc(e.name)}">${esc(e.name)}</span><span class="sz">${fmt.bytes(e.size)}</span>
      <span class="bar"><i style="width:${pct(e.size, total).toFixed(2)}%"></i></span><span class="pc">${pct(e.size, total).toFixed(1)}%</span><span class="mt">${meta}</span>`;
    if (e.kind === "dir") r.onclick = () => go(e.path);
    r.oncontextmenu = (ev) => {
      ev.preventDefault();
      openMenu(ev.clientX, ev.clientY, { path: e.path, name: e.name, kind: e.kind, size: e.size });
    };
    el.appendChild(r);
  }
  $("list-note").textContent = list?.rest_count ? `+ ${list.rest_count.toLocaleString()} more (${fmt.bytes(list.rest_size)})` : list?.entries.length ? "" : "empty";

  const tEl = $("types");
  tEl.innerHTML = "";
  const tTotal = types.reduce((a, t) => a + t.bytes, 0);
  types.forEach((t, i) => {
    const r = document.createElement("div");
    r.className = "row ext";
    const c = i < CATEGORICAL.length && !t.ext.endsWith("types") ? CATEGORICAL[i] : OTHER;
    r.innerHTML = `<span class="ic"><i class="sw" style="background:${c}"></i></span><span class="nm">${esc(t.ext)}</span><span class="sz">${fmt.bytes(t.bytes)}</span>
      <span class="bar"><i style="width:${pct(t.bytes, tTotal).toFixed(2)}%;background:${c}"></i></span><span class="pc">${pct(t.bytes, tTotal).toFixed(1)}%</span><span class="mt">${plural(t.count, "file")}</span>`;
    tEl.appendChild(r);
  });
}

// ── Views ──
function renderViewSeg() {
  const el = $("views");
  el.innerHTML = "";
  for (const x of VIEWS) {
    const b = document.createElement("button");
    b.className = x === current ? "on" : "";
    b.textContent = x.v.name;
    b.onclick = () => {
      if (x === current) return;
      const budgetChanged = x.budget !== current.budget;
      current = x;
      try {
        localStorage.setItem("mdisk.view", x.v.id);
      } catch {}
      renderViewSeg();
      if (budgetChanged && focus) go(focus);
      else draw();
    };
    el.appendChild(b);
  }
}

function draw() {
  cleanup?.();
  cleanup = null;
  nav.stop();
  canvasEl.innerHTML = "";
  tooltip.hide();
  $("hint").hidden = !hier;
  if (!hier) return;
  $("view-name").textContent = baseName(focus);
  $("view-blurb").textContent = `${fmt.bytes(hier.value ?? sumOf(hier))} · ${plural(hier.files, "file")} · ${current.blurb}`;
  const { width, height } = canvasEl.getBoundingClientRect();
  const head = stage.querySelector(".stage-head") as HTMLElement;
  const inset = { top: app.classList.contains("full") ? 70 : head.offsetHeight + 4, bottom: 40 };
  try {
    const ctx = { width: Math.floor(width), height: Math.floor(height), tooltip, inset, nav: nav.begin() };
    cleanup = current.v.render(hier, canvasEl, ctx);
    dimLeftovers();
    nav.end(canvasEl, ctx.width / 2, inset.top + (ctx.height - inset.top - inset.bottom) / 2, !!current.v.spin);
  } catch (e) {
    console.error(e);
    canvasEl.innerHTML = `<div class="loading">This view couldn't draw this folder: ${esc((e as Error).message)}</div>`;
  }
}
// "N smaller items" tiles are leftovers, not real files: fade them so they don't read as one.
function dimLeftovers() {
  for (const el of canvasEl.querySelectorAll<SVGElement>("rect, path, circle")) {
    if ((el as any).__data__?.data?.kind === "other") el.style.opacity = "0.35";
  }
}
const sumOf = (h: Hier): number => (h.children?.length ? h.children.reduce((a, c) => a + sumOf(c), 0) : h.value ?? 0);

// The views bind d3 hierarchy nodes to their marks; walk up from the clicked element to one.
function itemAt(target: EventTarget | null): { path: string; name: string; kind: string; size: number } | null {
  for (let el = target as any; el && el !== canvasEl; el = el.parentNode) {
    const d = el.__data__;
    const h = d?.data?.path ? d.data : null;
    if (h) return { path: h.path, name: h.name, kind: h.kind, size: d.value ?? h.value ?? 0 };
  }
  return null;
}
canvasEl.addEventListener("dblclick", (e) => {
  const it = itemAt(e.target);
  if (it?.kind === "dir" && it.path !== focus) go(it.path);
});
canvasEl.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const it = itemAt(e.target);
  if (it) openMenu(e.clientX, e.clientY, it);
});

// ── Right-click menu ──
const menu = $("menu");
function closeMenu() {
  menu.hidden = true;
}
function openMenu(x: number, y: number, it: { path: string; name: string; kind: string; size: number }) {
  tooltip.hide();
  menu.innerHTML = "";
  const item = (label: string, fn: () => void, cls = "") => {
    const b = document.createElement("button");
    b.textContent = label;
    b.className = cls;
    b.onclick = () => {
      closeMenu();
      fn();
    };
    menu.appendChild(b);
  };
  const head = document.createElement("div");
  head.className = "menu-head";
  head.innerHTML = `<b>${esc(it.name)}</b><small>${fmt.bytes(it.size)}</small>`;
  menu.appendChild(head);
  if (it.kind === "other") {
    item("Open the folder they're in", () => go(it.path));
  } else {
    if (it.kind === "dir" && it.path !== focus) item("Open here", () => go(it.path));
    item(it.kind === "dir" ? "Open in Explorer" : "Open", () => call("open", { path: it.path }));
    item("Show in Explorer", () => call("reveal", { path: it.path }));
    item("Copy path", () => navigator.clipboard.writeText(it.path).then(() => toast("Path copied")));
    if (it.kind === "dir") item("Rescan", () => rescan(it.path));
    if (!isRoot(it.path)) item("Move to Recycle Bin…", () => confirmRecycle(it), "danger");
  }
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 8) + "px";
  menu.style.top = Math.min(y, innerHeight - r.height - 8) + "px";
}
window.addEventListener("mousedown", (e) => {
  if (!menu.hidden && !menu.contains(e.target as Node)) closeMenu();
});

function confirmRecycle(it: { path: string; name: string; kind: string; size: number }) {
  const m = $("modal");
  m.hidden = false;
  m.innerHTML = `<div class="dialog"><h2>Move to Recycle Bin?</h2>
    <p><b>${esc(it.name)}</b> · ${fmt.bytes(it.size)}</p><p class="path">${esc(it.path)}</p>
    <p class="muted">You can restore it from the Recycle Bin. Space is only freed once the bin is emptied.</p>
    <div class="btns"><button class="btn" id="m-no">Cancel</button><button class="btn danger" id="m-yes">Move to Recycle Bin</button></div></div>`;
  const close = () => (m.hidden = true);
  $("m-no").onclick = close;
  $("m-yes").onclick = async () => {
    close();
    const r = await call<{ freed: number; summary: Summary }>("recycle", { paths: [it.path] });
    if (!r) return;
    summary = r.summary;
    toast(`Moved ${it.name} (${fmt.bytes(r.freed)}) to the Recycle Bin`);
    let f = focus;
    while (f !== it.path && f.startsWith(it.path + "\\")) f = parentOf(f)!;
    go(f === it.path ? parentOf(f)! : f);
  };
  $("m-yes").focus();
}

async function rescan(path: string) {
  const l = document.createElement("div");
  l.className = "loading";
  l.textContent = `Rescanning ${baseName(path)}…`;
  stage.appendChild(l);
  const s = await call<Summary>("rescan", { path });
  l.remove();
  if (s) {
    summary = s;
    go(focus);
  }
}

// ── Chrome ──
const toggleFull = () => {
  app.classList.toggle("full");
  paintSky(sky);
  draw();
};
$("fullscreen").onclick = toggleFull;
$("up").onclick = () => {
  const p = parentOf(focus);
  if (p) go(p);
};
$("rescan").onclick = () => focus && rescan(focus);
$("pick").onclick = pickFolder;
$("home").onclick = (e) => {
  e.preventDefault();
  if (scanning) return;
  summary = null;
  hier = null;
  focus = "";
  draw();
  renderDrives();
  $("side").classList.remove("has");
  $("sum").innerHTML = $("crumbs").innerHTML = $("list").innerHTML = $("types").innerHTML = "";
  $("view-name").textContent = $("view-blurb").textContent = "";
  renderWelcome();
};
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeMenu();
    $("modal").hidden = true;
    if (app.classList.contains("full")) toggleFull();
  }
  if (!$("modal").hidden || !summary) return;
  if (e.key === "f" || e.key === "F") toggleFull();
  if (e.key === "Backspace" || (e.altKey && e.key === "ArrowLeft")) $("up").click();
  if (e.key === "F5") {
    e.preventDefault();
    rescan(focus);
  }
});
let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    paintSky(sky);
    draw();
  }, 200);
});

// Hook for scripted tests (the native folder picker can't be driven from a script).
(window as any).__mdisk = { startScan, go };

// ── Boot ──
applyTheme(savedThemeId());
renderViewSeg();
invoke<Drive[]>("drives").then((d) => {
  drives = d;
  renderDrives();
  renderWelcome();
});
