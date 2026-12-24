/**
 * The small bell of the player's own tricks (MVP-MATCH-06): each combo level is one step higher, so
 * a growing chain can be heard without looking at the meter. A finished prank is a rising run.
 */
export interface ChimeNote {
  readonly hz: number;
  /** Seconds after the first note. */
  readonly at: number;
}

export const CHIME_GAIN = 0.22;
const ROOT_HZ = 523.25;
/** A pentatonic scale never clashes with the music under it. */
const STEPS = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3] as const;

export function chimeNotes(kind: 'combo' | 'prank', level = 1): readonly ChimeNote[] {
  if (kind === 'prank')
    return [1, 5 / 4, 3 / 2, 2].map((step, i) => ({ hz: ROOT_HZ * step, at: i * 0.09 }));
  const step = STEPS[Math.min(STEPS.length, Math.max(1, Math.round(level))) - 1] ?? 1;
  return [{ hz: ROOT_HZ * step, at: 0 }];
}
