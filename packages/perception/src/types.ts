import type { AgentId, HumanPosture, SimEvent, V3 } from '@hvf/core';

/**
 * Perception is the only channel through which an AI learns about its opponent (TDD 3.7).
 * AI packages may import this package and @hvf/core, nothing else from the sim; lint and the
 * stack guard enforce that.
 *
 * A snapshot holds three things: what the observer sensed of the opponent (seen, heard, touched,
 * always noisy), what the observer knows about itself (its own body, like proprioception) and the
 * events that concern it. Nothing in it is the opponent's true state.
 */

/** What kind of thing a visual contact is. */
export type ContactPart = 'fly' | 'hand' | 'head';

export interface VisualContact {
  readonly target: AgentId;
  readonly part: ContactPart;
  /** Which hand it is, for a hand contact. */
  readonly hand?: 'left' | 'right';
  /** Where the target appeared, metres (with perception noise). */
  readonly position: V3;
  /** Rough size of the thing, metres: the fly body, the palm, the head. Angular size is size / distance. */
  readonly size: number;
  /** 0..1 chance the observer had of noticing it this time (angular size, motion, contrast, light). */
  readonly confidence: number;
  readonly tick: number;
}

export interface AudioContact {
  readonly target: AgentId;
  /** Approximate unit direction only: hearing never gives an exact position. */
  readonly direction: V3;
  /** Coarse distance estimate, metres; the error grows with distance. */
  readonly distance: number;
  readonly loudness: number;
  readonly tick: number;
}

export interface TouchContact {
  readonly target: AgentId;
  /** Point on the body where the fly landed, metres. */
  readonly position: V3;
  readonly tick: number;
}

/** A hand of the observer's own body (the human feels where its hands are). */
export interface HandSelf {
  readonly palm: V3;
  /** Hand phase from @hvf/hands (idle, strike, hold, clap, grab, holding, wave). */
  readonly phase: string;
  readonly holding: boolean;
  /** The hand hurts (Hand Pain). */
  readonly pain: boolean;
}

export interface HumanSelf {
  readonly role: 'human';
  /** Agent position: the seat point on the bed, or where the body stands. */
  readonly position: V3;
  readonly posture: HumanPosture;
  /** The body is in the middle of a posture change. */
  readonly moving: boolean;
  /** Facing, radians (0 = -Z, positive toward +X). */
  readonly yaw: number;
  readonly eye: V3;
  readonly head: V3;
  readonly leftShoulder: V3;
  readonly rightShoulder: V3;
  readonly left: HandSelf;
  readonly right: HandSelf;
  /** The 45 s rage is running (MVP-MATCH-05). */
  readonly rage: boolean;
}

export type FlySelfMode = 'flying' | 'landed' | 'takeoff' | 'stunned' | 'dead' | 'caught';

export interface FlySelf {
  readonly role: 'fly';
  readonly position: V3;
  readonly velocity: V3;
  readonly forward: V3;
  readonly up: V3;
  /** Normal of the surface it sits on. */
  readonly normal: V3;
  readonly mode: FlySelfMode;
  readonly surfaceId: string;
  /** 0..1 */
  readonly stamina: number;
  readonly exhausted: boolean;
  /** A buzz can start now (no buzz running, no wait). */
  readonly buzzReady: boolean;
  /** The fly can feel when its own species skill has recharged. */
  readonly skillReady?: boolean;
  /** A meal can start now (the wait after the last one is over). */
  readonly eatReady: boolean;
  readonly eats: number;
}

/** What a fly can read off the human it sees: how it holds itself, never its mind. */
export interface HumanObservation {
  readonly human: AgentId;
  readonly posture: HumanPosture;
  readonly eyesOpen: boolean;
  /** Unit direction the human looks. */
  readonly gaze: V3;
  readonly head: V3;
  /** Unit vector from the human's left to right shoulder (its right side). */
  readonly right: V3;
  /** Top of the face box, where a fly lying on its back lands. */
  readonly faceTop: V3;
  readonly tick: number;
}

/** Which lights are on, as anyone in the room sees. */
export interface LightsView {
  readonly ceiling: boolean;
  readonly nightlight: boolean;
  /** The nightlight's lamp broke: its switch does nothing. */
  readonly nightlightBroken: boolean;
}

/** What one agent perceived during the latest perception tick. */
export interface PerceptionSnapshot {
  readonly observer: AgentId;
  readonly tick: number;
  readonly seen: readonly VisualContact[];
  readonly heard: readonly AudioContact[];
  readonly touched: readonly TouchContact[];
  /** The observer's own body. Absent in snapshots built by hand in tests of the helpers. */
  readonly self?: HumanSelf | FlySelf;
  /** A fly's view of the human, when the human's head is in view. */
  readonly human?: HumanObservation;
  readonly lights?: LightsView;
  /** Events since the previous snapshot that the observer can know about. */
  readonly events?: readonly SimEvent[];
}

export function emptyPerception(observer: AgentId, tick: number): PerceptionSnapshot {
  return { observer, tick, seen: [], heard: [], touched: [] };
}

/** Keeps only contacts at or above a confidence; difficulty tuning works on noise and delay, never on extra data. */
export function filterSeen(p: PerceptionSnapshot, minConfidence: number): PerceptionSnapshot {
  return { ...p, seen: p.seen.filter((c) => c.confidence >= minConfidence) };
}
