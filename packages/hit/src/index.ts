import type { SimSystem } from '@hvf/core';
import { DEFAULT_FLY_PARAMS } from '@hvf/flight';

/**
 * Hit rules from GDD 2.3. All checks are swept tests between two substeps, so a fast hand never
 * passes through the fly at any frame rate. Physics (Rapier) never decides a hit.
 */
export interface HitParams {
  /** A strike kills only above this normal speed, m/s. */
  readonly strikeSpeedThreshold: number;
  /** Extra clearance added to the fly diameter when checking finger gaps, metres. */
  readonly gapSafetyMargin: number;
  /** Time the fly has to escape a hand that is closing, seconds. */
  readonly grabEscapeWindow: number;
  /** A miss closer than this while the hand moves fast counts as a Near Miss, metres. */
  readonly nearMissDistance: number;
  readonly nearMissMinHandSpeed: number;
  /** Fly collision radius, metres (shared with @hvf/flight). */
  readonly flyRadius: number;
}

export const DEFAULT_HIT_PARAMS: HitParams = {
  strikeSpeedThreshold: 2.5,
  gapSafetyMargin: 0.001,
  grabEscapeWindow: 0.3,
  nearMissDistance: 0.008,
  nearMissMinHandSpeed: 2,
  flyRadius: DEFAULT_FLY_PARAMS.radius,
};

/** Smallest finger gap (metres) the fly can slip through. */
export function minEscapeGap(p: HitParams = DEFAULT_HIT_PARAMS): number {
  return 2 * p.flyRadius + p.gapSafetyMargin;
}

/** Hit system (substep phase). STUB: swept capsule vs sphere comes in Phase 0 and M2. */
export function createHitSystem(
  params: HitParams = DEFAULT_HIT_PARAMS,
): SimSystem & { readonly params: HitParams } {
  return { id: 'hit', phase: 'hit', tickDivisor: 1, params, step: () => {} };
}
