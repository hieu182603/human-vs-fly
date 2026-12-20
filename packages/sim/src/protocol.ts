import type { AgentSpec, SimEvent } from '@hvf/core';

/**
 * Messages between the main thread and the sim Web Worker (TDD 3.2). Plain postMessage with
 * transferable buffers; SharedArrayBuffer is not required (it needs COOP/COEP headers, which
 * break embedding on game portals).
 */
export type ToWorker =
  | {
      readonly type: 'start';
      readonly seed: number;
      readonly mapId: string;
      readonly agents: readonly AgentSpec[];
    }
  /** Quantized Command (32 bytes) for one locally controlled agent; transferred. */
  | { readonly type: 'command'; readonly agent: number; readonly command: Int16Array }
  | { readonly type: 'pause' }
  | { readonly type: 'resume' }
  /** Determinism self-test (MVP-TECH-01): run the scripted match headless and report the hash. */
  | { readonly type: 'selftest'; readonly seed: number; readonly ticks: number };

export type FromWorker =
  | { readonly type: 'ready'; readonly simHz: number }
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
  | {
      readonly type: 'selftest';
      readonly seed: number;
      readonly ticks: number;
      readonly hash: number;
    }
  | { readonly type: 'error'; readonly message: string };
