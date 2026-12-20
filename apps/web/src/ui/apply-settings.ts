import type { Settings } from '@hvf/sim/rules';

/**
 * How settings reach the game while it runs (MVP-UI-04: a change takes effect at once, except the
 * render backend). Pure helpers; main.ts calls them every frame.
 */

/**
 * A camera angle moved from `before` to `after` this frame by an input; scale that movement by
 * the sensitivity, and flip it if the axis is inverted. The rest of the angle is untouched.
 */
export function scaleLook(
  before: number,
  after: number,
  sensitivity: number,
  invert = false,
): number {
  const d = after - before;
  return before + d * sensitivity * (invert ? -1 : 1);
}

/** CSS font-size percentage for the UI text size setting. */
export function uiFontPercent(s: Pick<Settings, 'textScale'>): number {
  return s.textScale;
}

/** The mouse look rate of the input device for the sensitivity setting (base 0.0025 rad/px). */
export function mouseRate(s: Pick<Settings, 'mouseSensitivity'>): number {
  return 0.0025 * s.mouseSensitivity;
}

/** Frame cap in fps for the setting; 0 means the preset decides. */
export function fpsCap(s: Pick<Settings, 'fpsLimit'>, presetFps: number): number {
  return s.fpsLimit > 0 ? s.fpsLimit : presetFps;
}

/** `?backend=` style value the renderer understands for the backend setting. */
export function backendQuery(s: Pick<Settings, 'backend'>): string {
  return s.backend === 'auto' ? '' : `?backend=${s.backend}`;
}
