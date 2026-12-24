/**
 * Colours of the UI (MVP-A11Y-01: text contrast at least 4.5:1, never colour as the only signal).
 * One table so a test can check every text and background pair, and the CSS is generated from it.
 */
export const COLORS = {
  panel: '#15171c',
  panelRaised: '#262a33',
  panelFocus: '#3a4150',
  text: '#f2f4f8',
  textMuted: '#b9c0cc',
  accent: '#ffcf4a',
  accentText: '#15171c',
  danger: '#ff8a7a',
  good: '#7ee29b',
  /** Backing of HUD text drawn over the 3D scene (alpha over any scene). */
  hudBack: '#0a0b0e',
} as const;
export const HUD_BACK_ALPHA = 0.72;

/** [text, background, what] pairs the UI uses; all must reach 4.5:1. */
export const TEXT_PAIRS: ReadonlyArray<readonly [string, string, string]> = [
  [COLORS.text, COLORS.panel, 'text on panel'],
  [COLORS.textMuted, COLORS.panel, 'muted text on panel'],
  [COLORS.text, COLORS.panelRaised, 'text on button'],
  [COLORS.textMuted, COLORS.panelRaised, 'muted text on button'],
  [COLORS.text, COLORS.panelFocus, 'text on focused button'],
  [COLORS.accent, COLORS.panel, 'accent text on panel'],
  [COLORS.accentText, COLORS.accent, 'text on accent button'],
  [COLORS.danger, COLORS.panel, 'danger text on panel'],
  [COLORS.good, COLORS.panel, 'good text on panel'],
  // Use the less contrasting end of each Moon button gradient.
  ['#fff6df', '#2957a3', 'Moon secondary button'],
  ['#051849', '#ff8300', 'Moon primary button and selected option'],
  ['#102959', '#ffa81f', 'resume and retry'],
  ['#70371e', '#ffefce', 'guide on paper'],
  ['#fff5df', '#173967', 'settings select'],
];

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function parseHex(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function luminance(rgb: readonly [number, number, number]): number {
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

/** WCAG contrast ratio of two colours, 1 to 21. */
export function contrastRatio(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** The backing colour of HUD text composited over the worst-case scene pixels (white or black). */
export function hudBackOver(scene: 0 | 255): [number, number, number] {
  const [r, g, b] = parseHex(COLORS.hudBack);
  const mix = (c: number): number => Math.round(c * HUD_BACK_ALPHA + scene * (1 - HUD_BACK_ALPHA));
  return [mix(r), mix(g), mix(b)];
}

export function themeCss(): string {
  return `:root{--panel:${COLORS.panel};--raised:${COLORS.panelRaised};--focus:${COLORS.panelFocus};--text:${COLORS.text};--muted:${COLORS.textMuted};--accent:${COLORS.accent};--accent-text:${COLORS.accentText};--danger:${COLORS.danger};--good:${COLORS.good};--hud-back:rgba(10,11,14,${HUD_BACK_ALPHA})}`;
}
