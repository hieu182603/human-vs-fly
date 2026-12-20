import type { SimSystem } from '@hvf/core';

/**
 * Fly flight parameters. Starting values are estimates for a house fly (TDD 3.5) and will be
 * measured and locked at the end of Phase 0. Kept in data so they can be tuned without code.
 */
export interface FlyParams {
  /** kg */
  readonly mass: number;
  /** Collision sphere radius in metres (GDD 2.3: about 4 mm). */
  readonly radius: number;
  /** m/s */
  readonly maxSpeed: number;
  /** m/s^2 */
  readonly maxAcceleration: number;
  /** Linear drag coefficient, 1/s */
  readonly linearDrag: number;
  /** rad/s */
  readonly maxTurnRate: number;
  /** Highest speed at which a landing succeeds, m/s */
  readonly maxLandingSpeed: number;
  /** Take-off charge time, seconds */
  readonly takeOffCharge: number;
}

export const DEFAULT_FLY_PARAMS: FlyParams = {
  mass: 1.2e-5,
  radius: 0.004,
  maxSpeed: 2.5,
  maxAcceleration: 20,
  linearDrag: 4,
  maxTurnRate: 20,
  maxLandingSpeed: 0.6,
  takeOffCharge: 0.03,
};

export function validateFlyParams(p: FlyParams): string[] {
  const errors: string[] = [];
  for (const [key, value] of Object.entries(p)) {
    if (!Number.isFinite(value) || value <= 0) errors.push(`${key} must be a positive number`);
  }
  if (p.maxLandingSpeed >= p.maxSpeed) errors.push('maxLandingSpeed must be below maxSpeed');
  return errors;
}

/**
 * Flight system (substep phase, 480 Hz). STUB: the flight model is built in Phase 0
 * (prototype) and M1. It intentionally changes nothing yet.
 */
export function createFlightSystem(
  params: FlyParams = DEFAULT_FLY_PARAMS,
): SimSystem & { readonly params: FlyParams } {
  return { id: 'flight', phase: 'flight', tickDivisor: 1, params, step: () => {} };
}
