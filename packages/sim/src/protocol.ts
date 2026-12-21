import type { AgentSpec, FlySpecies, SimEvent } from '@hvf/core';
import type { Difficulty } from './difficulty.ts';
import type { MatchHud, MatchSummary, PlayerRole } from './match.ts';

/**
 * Messages between the main thread and the sim Web Worker (TDD 3.2). Plain postMessage with
 * transferable buffers; SharedArrayBuffer is not required (it needs COOP/COEP headers, which
 * break embedding on game portals).
 */
export type ToWorker =
  /** A real match (MVP-FLOW-04): the worker plans the start from the seed and runs the clock. */
  | {
      readonly type: 'start';
      readonly mode: 'match';
      readonly seed: number;
      readonly mapId: string;
      readonly maxDynamicProps?: number;
      readonly playerRole: PlayerRole;
      readonly species?: FlySpecies;
      readonly durationSeconds: number;
      readonly difficulty?: Difficulty;
    }
  /** Free test room with agents placed by hand and no clock (strike tests from Phase 0). */
  | {
      readonly type: 'start';
      readonly mode: 'sandbox';
      readonly seed: number;
      readonly mapId: string;
      readonly maxDynamicProps?: number;
      readonly agents: readonly AgentSpec[];
    }
  /** Quantized Command (32 bytes) for one locally controlled agent; transferred. */
  | { readonly type: 'command'; readonly agent: number; readonly command: Int16Array }
  | { readonly type: 'pause' }
  | { readonly type: 'resume' }
  /** A replay ended or was skipped. Also starts the Rage clock after its intro (MVP-MATCH-05). */
  | { readonly type: 'cinematicDone' }
  /** Determinism self-test (MVP-TECH-01): run the scripted match headless and report the hash. */
  | { readonly type: 'selftest'; readonly seed: number; readonly ticks: number };

export type FromWorker =
  | { readonly type: 'ready'; readonly simHz: number; readonly seed: number }
  /** Render snapshot (see @hvf/core snapshot layout); transferred. */
  | {
      readonly type: 'snapshot';
      readonly tick: number;
      readonly stateHash: number;
      readonly data: Float32Array;
      /** Hand capsules and fly modes (Simulation.writePose layout); transferred. */
      readonly pose: Float32Array;
    }
  | { readonly type: 'events'; readonly events: readonly SimEvent[] }
  /** HUD numbers after each batch of ticks (match mode only). */
  | { readonly type: 'hud'; readonly hud: MatchHud }
  /** Sent once when the match ends: everything the results screen needs. */
  | { readonly type: 'result'; readonly summary: MatchSummary }
  | {
      readonly type: 'selftest';
      readonly seed: number;
      readonly ticks: number;
      readonly hash: number;
    }
  | { readonly type: 'error'; readonly message: string };
