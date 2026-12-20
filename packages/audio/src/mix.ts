/**
 * Mix buses (MVP-AUD-04): Tổng (master), Nhạc, Hiệu ứng, Âm nền, Giao diện. The buzz, hit sounds
 * and the human's voice all run through the effects bus; music (MVP-AUD-05, M6) has its own.
 */
export const AUDIO_BUSES = ['master', 'music', 'sfx', 'ambience', 'ui'] as const;
export type AudioBus = (typeof AUDIO_BUSES)[number];

export const BUS_LABELS: Readonly<Record<AudioBus, string>> = {
  master: 'Tổng',
  music: 'Nhạc',
  sfx: 'Hiệu ứng',
  ambience: 'Âm nền',
  ui: 'Giao diện',
};

/** Starting level of each bus in dB (the player changes them in settings, M6). */
export const DEFAULT_BUS_DB: Readonly<Record<AudioBus, number>> = {
  master: 0,
  music: -8,
  sfx: 0,
  ambience: -14,
  ui: -4,
};

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

/** Seconds the whole mix takes to fade out when the game pauses, and back in on resume. */
export const PAUSE_FADE_SECONDS = 0.35;
