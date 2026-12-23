import type { SimEvent } from '@hvf/core';
import type { ActPose, HumanAct } from '@hvf/render';

/** Real seconds into the rage replay when the roar starts: the camera has begun to pull back. */
export const ROAR_AT = 1.4;
/** Seconds the celebration or surrender is shown before the result screen covers the room. */
export const FINALE_SECONDS = 2.4;

/** What the frame shows that decides which performance plays. */
export interface Stage {
  /** Real seconds. */
  readonly now: number;
  /** The cinematic on screen and how long it has run, if any. */
  readonly shot: { readonly kind: string; readonly elapsed: number } | null;
  /** Set once the match is over. */
  readonly winner: 'human' | 'fly' | null;
  readonly lying: boolean;
}

/**
 * Picks which of the Blender performances the human plays. In play only the face acts, because the
 * drawn hands must stay the ones the hit test uses.
 */
export class HumanActs {
  private name: HumanAct | null = null;
  private since = 0;
  private finaleAt: number | null = null;

  reset(): void {
    this.name = null;
    this.finaleAt = null;
  }

  onEvent(e: SimEvent, now: number): void {
    const name = reaction(e);
    if (!name) return;
    this.name = name;
    this.since = now;
  }

  pick({ now, shot, winner, lying }: Stage): ActPose | null {
    if (shot) {
      if (shot.kind === 'rage' && shot.elapsed >= ROAR_AT)
        return { name: 'roar', time: shot.elapsed - ROAR_AT, wholeBody: !lying };
      return null;
    }
    if (winner) {
      this.finaleAt ??= now;
      return {
        name: winner === 'human' ? 'victory' : 'give-up',
        time: now - this.finaleAt,
        wholeBody: !lying,
      };
    }
    return this.name && { name: this.name, time: now - this.since, wholeBody: false };
  }
}

function reaction(e: SimEvent): HumanAct | null {
  switch (e.type) {
    case 'HandPain':
    case 'SelfSlap':
      return 'wince';
    case 'StrikeMissed':
      return 'miss';
    case 'FlyLanded':
      return e.surfaceId.startsWith('face:') ? 'flinch' : null;
    default:
      return null;
  }
}
