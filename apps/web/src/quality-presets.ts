/**
 * Graphics presets (spec section 9.4, MVP-PERF-02). Pure data and small controllers, no DOM, so
 * Node tests cover them. The app reads the chosen preset for the pixel ratio, the frame cap and
 * dynamic resolution; `maxDynamicProps` is the preset's limit on moving Rapier props (spec 4.3:
 * 8 normally, 5 on Mobile) and is read by the match setup, not applied here.
 */
export type PresetName = 'low' | 'medium' | 'high' | 'mobile';

export interface QualityPreset {
  readonly name: PresetName;
  /** Highest device pixel ratio the canvas uses. */
  readonly maxPixelRatio: number;
  /** Frame cap; 0 means follow the display. */
  readonly targetFps: number;
  /** Dynamic resolution may scale the pixel ratio between these fractions. */
  readonly minScale: number;
  readonly maxScale: number;
  readonly maxDynamicProps: number;
  readonly shadows: boolean;
  readonly postProcessing: boolean;
  readonly ambientOcclusion: boolean;
}

export const PRESETS: Readonly<Record<PresetName, QualityPreset>> = {
  low: {
    name: 'low',
    shadows: false,
    postProcessing: false,
    ambientOcclusion: false,
    maxPixelRatio: 1,
    targetFps: 0,
    minScale: 0.6,
    maxScale: 1,
    maxDynamicProps: 8,
  },
  medium: {
    name: 'medium',
    shadows: true,
    postProcessing: true,
    ambientOcclusion: false,
    maxPixelRatio: 1.5,
    targetFps: 0,
    minScale: 0.65,
    maxScale: 1,
    maxDynamicProps: 8,
  },
  high: {
    name: 'high',
    shadows: true,
    postProcessing: true,
    ambientOcclusion: true,
    maxPixelRatio: 2,
    targetFps: 0,
    minScale: 0.75,
    maxScale: 1,
    maxDynamicProps: 8,
  },
  mobile: {
    name: 'mobile',
    shadows: false,
    postProcessing: false,
    ambientOcclusion: false,
    maxPixelRatio: 1.25,
    targetFps: 30,
    minScale: 0.5,
    maxScale: 1,
    maxDynamicProps: 5,
  },
};

/** The next lighter preset for a computer that cannot keep up, or undefined at the bottom. */
export function lighterPreset(preset: QualityPreset): QualityPreset | undefined {
  if (preset.name === 'high') return PRESETS.medium;
  return preset.name === 'medium' ? PRESETS.low : undefined;
}

export function isPresetName(v: string | null | undefined): v is PresetName {
  return v === 'low' || v === 'medium' || v === 'high' || v === 'mobile';
}

export interface DeviceHints {
  /** matchMedia('(pointer: coarse)'): the main pointer is a finger. */
  readonly coarsePointer: boolean;
  /** Touch points; a phone has 5 or more. */
  readonly maxTouchPoints?: number;
}

/**
 * The preset to start with: ?quality=mobile|low|medium|high wins, else a touch-first device gets
 * Mobile and everything else High. The player can change it later in Settings (M6).
 */
export function choosePreset(search: string, device: DeviceHints): QualityPreset {
  const q = new URLSearchParams(search).get('quality');
  if (isPresetName(q)) return PRESETS[q];
  return device.coarsePointer ? PRESETS.mobile : PRESETS.high;
}

/** Pixel ratio for the canvas: the display's, capped by the preset, times the dynamic scale. */
export function pixelRatioFor(preset: QualityPreset, devicePixelRatio: number, scale = 1): number {
  const capped = Math.min(Math.max(devicePixelRatio, 1), preset.maxPixelRatio);
  return Math.max(0.5, capped * Math.min(preset.maxScale, Math.max(preset.minScale, scale)));
}

/**
 * Frame cap on a display that runs faster than the target (a 60 Hz phone with a 30 fps target
 * draws every second frame). `accept(now)` is true when a frame should be drawn.
 */
export class FrameLimiter {
  private last = -Infinity;
  private readonly interval: number;

  constructor(targetFps: number) {
    this.interval = targetFps > 0 ? 1000 / targetFps : 0;
  }

  accept(now: number): boolean {
    if (this.interval === 0) return true;
    // 3 ms of slack so a 60 Hz display (16.7 ms steps) lands on every second frame, not every third.
    if (now - this.last < this.interval - 3) return false;
    this.last = now;
    return true;
  }
}

/**
 * Dynamic resolution (spec 9.4): steps the render scale down when frames run over budget and
 * back up slowly when there is room. Moves in steps of 0.05 so the canvas is not resized every
 * frame, and only after a window of frames, so one hitch does nothing.
 */
export class DynamicResolution {
  scale: number;
  /** Still over budget at the smallest scale, for about three seconds: the preset is too heavy. */
  struggling = false;
  private slow = 0;
  private readonly times: number[] = [];
  private calm = 0;
  private readonly preset: QualityPreset;
  private readonly budgetMs: number;

  /** Frame budget `budgetMs` defaults to the preset's frame cap, else 60 fps. */
  constructor(
    preset: QualityPreset,
    budgetMs = preset.targetFps > 0 ? 1000 / preset.targetFps : 1000 / 60,
  ) {
    this.preset = preset;
    this.budgetMs = budgetMs;
    this.scale = preset.maxScale;
  }

  /** Feeds one frame time; returns true when the scale changed. */
  push(frameMs: number): boolean {
    this.times.push(frameMs);
    if (this.times.length < 30) return false;
    const avg = this.times.reduce((s, v) => s + v, 0) / this.times.length;
    this.times.length = 0;
    const before = this.scale;
    if (avg <= this.budgetMs * 1.15) this.slow = 0;
    if (avg > this.budgetMs * 1.15) {
      this.calm = 0;
      this.slow = before <= this.preset.minScale ? this.slow + 1 : 0;
      this.struggling = this.slow >= 4;
      this.scale = Math.max(this.preset.minScale, this.scale - 0.1);
    } else if (avg < this.budgetMs * 0.85) {
      // Only climb after four calm windows in a row (about two seconds at 60 fps).
      if (++this.calm >= 4) {
        this.calm = 0;
        this.scale = Math.min(this.preset.maxScale, this.scale + 0.05);
      }
    } else {
      this.calm = 0;
    }
    this.scale = Math.round(this.scale * 100) / 100;
    return this.scale !== before;
  }
}
