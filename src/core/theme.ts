// Two looks over the same deep-space style. Everything color-related reads from the active
// theme: the 2D palettes (core/palette.ts), the 3D space helpers (views/_space.ts) and the UI (CSS vars).

export interface Theme {
  id: string;
  name: string;
  /** Deep background behind every view */
  sky: string;
  ink: string;
  ink2: string;
  ink3: string;
  /** UI accent gradient (chips, active items, brand) */
  accent: string;
  accent2: string;
  /** Star colors from faint/cool to bright/hot; dust, stars and thread tints sample this */
  starTemps: string[];
  /** Tint of threads and fine lines */
  line: string;
  /** Hover highlight for traced links */
  hover: string;
  /** Eight categorical hues, fixed order. Validated (dark, against `sky`) with the dataviz validator. */
  categorical: string[];
  other: string;
  /** Hue for single-hue magnitude ramps */
  seqHue: string;
}

export const THEMES: Theme[] = [
  {
    id: "cosmos",
    name: "Cosmos",
    sky: "#010205",
    ink: "#eceef6",
    ink2: "#a4a8bc",
    ink3: "#62667a",
    accent: "#7fa2e8",
    accent2: "#d8deef",
    starTemps: ["#ffcf9e", "#ffe2c2", "#fff1e3", "#fbf8ff", "#e4ebff", "#cdd9ff", "#b4c6ff"],
    line: "#c9d3ea",
    hover: "#fff3df",
    // CVD dE 8.1 adjacent, normal-vision 15.7, L 0.48-0.67, chroma >= 0.1
    categorical: ["#5d8dd4", "#ae5a84", "#c28246", "#009689", "#c2695e", "#7a64b3", "#37844c", "#b08f3a"],
    other: "#5c6070",
    seqHue: "#9fb6ff",
  },
  {
    id: "ember",
    name: "Ember",
    sky: "#050201",
    ink: "#f6ece6",
    ink2: "#bfa99c",
    ink3: "#7c675b",
    accent: "#e0703a",
    accent2: "#f4c08a",
    starTemps: ["#7a200e", "#b33a18", "#d95a26", "#ec7f3e", "#f5a463", "#f9c690", "#fde3c4"],
    line: "#e48a52",
    hover: "#ffdcb4",
    // CVD dE 11.8 adjacent, normal-vision 15.2, L 0.48-0.67, chroma >= 0.1
    categorical: ["#d46a34", "#765092", "#b36300", "#0d9296", "#8b8c2e", "#b16389", "#b78a2c", "#b2403d"],
    other: "#6e5f58",
    seqHue: "#f0874a",
  },
];

const KEY = "mdisk.theme";
let current: Theme = THEMES[0];
const listeners: ((t: Theme) => void)[] = [];

export const theme = () => current;

export function onTheme(fn: (t: Theme) => void) {
  listeners.push(fn);
  fn(current);
}

export function setTheme(id: string) {
  current = THEMES.find((t) => t.id === id) ?? THEMES[0];
  try {
    localStorage.setItem(KEY, current.id);
  } catch {}
  listeners.forEach((fn) => fn(current));
}

export function savedThemeId(): string {
  try {
    return localStorage.getItem(KEY) ?? THEMES[0].id;
  } catch {
    return THEMES[0].id;
  }
}
