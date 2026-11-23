// Visual Art Direction tokens for DA 1 — « Cinéma Éclat / Crépuscule ».
// Shared by the engine AND exported from `../../engine` so custom agent SVG
// (`extra`, `behind`, `hold.node`, `props.node`, `definePiece`, `slots`)
// automatically speaks the exact same fine-tinted-line, warm-cinema visual language.

export type DaMood = 'vibrant' | 'drama' | 'tension' | 'memory';
export type DaStrokeRole = 'body' | 'head' | 'detail' | 'prop' | 'accent';

export type DaMoodTokens = {
  rim: string;
  rimOpacity: number;
  shadowTint: string;
  shadowOpacity: number;
  vignetteColor: string;
  vignette: number;
  grainOpacity: number;
  keyLight: string;
};

export const DA_THEME = {
  name: 'cinema-eclat' as const,
  /** Warm espresso-plum base ink (never harsh flat #000000 or heavy #1A1230). */
  ink: '#2C1F26',
  inkDeep: '#141724',
  pill: '#111726',
  cream: '#FAF5EC',
  paper: '#FBF6EA',
  gold: '#FFE27A',
  amber: '#F2A33A',
  coral: '#F06A4B',
  teal: '#2BB3A3',
  danger: '#FF5A4A',
  positive: '#5BE08A',
  strokes: {
    body: 2.2,
    head: 2.35,
    detail: 1.35,
    prop: 2.2,
    accent: 1.8,
  } as Record<DaStrokeRole, number>,
  fonts: {
    serif: "'Noto Serif', 'Liberation Serif', Georgia, serif",
    display: "'Bricolage Grotesque', system-ui, -apple-system, Segoe UI, sans-serif",
    mono: "'Fragment Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
    hand: "'Kalam', 'Noto Serif', Georgia, cursive",
  },
  moods: {
    vibrant: {
      rim: '#FFF1C7',
      rimOpacity: 0.46,
      shadowTint: '#3B2F4A',
      shadowOpacity: 0.24,
      vignetteColor: '#0C1222',
      vignette: 0.16,
      grainOpacity: 0.022,
      keyLight: '#FFF0C2',
    },
    drama: {
      rim: '#FFC884',
      rimOpacity: 0.52,
      shadowTint: '#252B46',
      shadowOpacity: 0.34,
      vignetteColor: '#080C18',
      vignette: 0.26,
      grainOpacity: 0.026,
      keyLight: '#FFD294',
    },
    tension: {
      rim: '#9AC0FF',
      rimOpacity: 0.48,
      shadowTint: '#162038',
      shadowOpacity: 0.4,
      vignetteColor: '#060A14',
      vignette: 0.34,
      grainOpacity: 0.028,
      keyLight: '#A8C8FF',
    },
    memory: {
      rim: '#FFE8BA',
      rimOpacity: 0.42,
      shadowTint: '#4A3646',
      shadowOpacity: 0.26,
      vignetteColor: '#1A1320',
      vignette: 0.24,
      grainOpacity: 0.032,
      keyLight: '#FFE6B3',
    },
  } as Record<DaMood, DaMoodTokens>,
};

function parseHex(hex: string): [number, number, number] | null {
  const s = hex.trim();
  if (!s.startsWith('#')) return null;
  let raw = s.slice(1);
  if (raw.length === 3) raw = raw[0]! + raw[0]! + raw[1]! + raw[1]! + raw[2]! + raw[2]!;
  else if (raw.length === 8) raw = raw.slice(0, 6);
  if (raw.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(raw)) return null;
  const n = parseInt(raw, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

function mixHex(a: string, b: string, k: number): string {
  const pa = parseHex(a);
  const pb = parseHex(b);
  if (!pa || !pb) return a;
  return toHex(pa[0] + (pb[0] - pa[0]) * k, pa[1] + (pb[1] - pa[1]) * k, pa[2] + (pb[2] - pa[2]) * k);
}

function scaleHex(hex: string, factor: number): string {
  const p = parseHex(hex);
  if (!p) return hex;
  return toHex(p[0] * factor, p[1] * factor, p[2] * factor);
}

/**
 * Tinted contour ink harmonized with the shape's fill colour (DA 1 signature: fine coloured-ink lines, never harsh pure black).
 * Example: `<rect fill={col} {...daStroke(col, 'prop')} />`
 */
export function daInk(fill: string, baseInk = DA_THEME.ink): string {
  const p = parseHex(fill);
  if (!p) return baseInk;
  const deepFill = toHex(p[0] * 0.42, p[1] * 0.38, p[2] * 0.46);
  return mixHex(baseInk, deepFill, 0.56);
}

/**
 * Colourful cinema shadow tone for cel-shading a fill (shifts slightly cooler/richer instead of muddy grey).
 */
export function daShade(fill: string, mood: DaMood = 'vibrant'): string {
  const tint = DA_THEME.moods[mood]?.shadowTint ?? DA_THEME.moods.vibrant.shadowTint;
  const dark = scaleHex(fill, 0.78);
  return mixHex(dark, tint, mood === 'drama' || mood === 'tension' ? 0.3 : 0.2);
}

/**
 * Warm/bright rim or highlight tone derived from a fill colour.
 */
export function daHighlight(fill: string, amount = 0.28): string {
  return mixHex(fill, '#FFF7E2', amount);
}

/**
 * Ready-to-spread SVG stroke props for custom agent drawings (`extra`, `behind`, `hold.node`, `props.node`, `definePiece`).
 * Example: `<path d="..." fill="#E07A5F" {...daStroke('#E07A5F', 'prop')} />`
 */
export function daStroke(
  fill: string,
  role: DaStrokeRole = 'prop',
): { stroke: string; strokeWidth: number; strokeLinejoin: 'round'; strokeLinecap: 'round' } {
  return {
    stroke: daInk(fill),
    strokeWidth: DA_THEME.strokes[role] ?? DA_THEME.strokes.prop,
    strokeLinejoin: 'round',
    strokeLinecap: 'round',
  };
}

/** Map a room time/mood (`day` | `dusk` | `night` or look name) to a DA 1 cinema mood preset. */
export function daMoodFrom(mood?: string): DaMood {
  if (mood === 'night' || mood === 'tension' || mood === 'nightmare') return 'tension';
  if (mood === 'dusk' || mood === 'drama') return 'drama';
  if (mood === 'memory') return 'memory';
  return 'vibrant';
}
