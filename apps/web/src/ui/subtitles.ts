import type { SimEvent } from '@hvf/core';
import type { StringKey } from '../l10n/index.ts';

/**
 * Subtitles for the sounds that matter (MVP-A11Y-01): the buzz close by, things breaking and the
 * human crying out. Pure: an event in, a string key (or null) out, with a cooldown per key so a
 * burst of events does not flood the screen.
 */
export const SUBTITLE_COOLDOWN_TICKS = 120;
export const SUBTITLE_SHOW_TICKS = 180;

export function subtitleFor(e: SimEvent): StringKey | null {
  switch (e.type) {
    case 'FlyBuzzed':
      return 'subtitle.buzz';
    case 'PropBroken':
      return 'subtitle.broken';
    case 'HandPain':
    case 'SelfSlap':
      return 'subtitle.cry';
    default:
      return null;
  }
}

export class SubtitleTracker {
  private readonly last = new Map<StringKey, number>();

  /** The subtitle to show for this event now, or null (no sound of note, or still on cooldown). */
  offer(e: SimEvent): StringKey | null {
    const key = subtitleFor(e);
    if (!key) return null;
    const last = this.last.get(key);
    if (last !== undefined && e.tick - last < SUBTITLE_COOLDOWN_TICKS) return null;
    this.last.set(key, e.tick);
    return key;
  }
}
