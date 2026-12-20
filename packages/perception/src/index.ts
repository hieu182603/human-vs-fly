import type { AgentId } from '@hvf/core';

/**
 * Perception is the only channel through which an AI learns about its opponent (TDD 3.7).
 * AI packages may import this package and @hvf/core, nothing else from the sim; lint and the
 * stack guard enforce that.
 */
export type Vec3 = readonly [number, number, number];

export interface VisualContact {
  readonly target: AgentId;
  /** Where the target appeared, metres. */
  readonly position: Vec3;
  /** 0..1 detection confidence from angular size, motion, contrast and light. */
  readonly confidence: number;
  readonly tick: number;
}

export interface AudioContact {
  readonly target: AgentId;
  /** Approximate unit direction only: hearing never gives an exact position. */
  readonly direction: Vec3;
  readonly loudness: number;
  readonly tick: number;
}

export interface TouchContact {
  readonly target: AgentId;
  /** Point on the body where the fly landed, metres. */
  readonly position: Vec3;
  readonly tick: number;
}

/** What one agent perceived during the latest perception tick. */
export interface PerceptionSnapshot {
  readonly observer: AgentId;
  readonly tick: number;
  readonly seen: readonly VisualContact[];
  readonly heard: readonly AudioContact[];
  readonly touched: readonly TouchContact[];
}

export function emptyPerception(observer: AgentId, tick: number): PerceptionSnapshot {
  return { observer, tick, seen: [], heard: [], touched: [] };
}

/** Keeps only contacts at or above a confidence; difficulty tuning works on noise and delay, never on extra data. */
export function filterSeen(p: PerceptionSnapshot, minConfidence: number): PerceptionSnapshot {
  return { ...p, seen: p.seen.filter((c) => c.confidence >= minConfidence) };
}
