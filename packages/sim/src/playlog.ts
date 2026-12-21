import type { FlySpecies, SimEvent } from '@hvf/core';
import type { Difficulty } from './difficulty.ts';
import type { MatchSummary } from './match.ts';

/**
 * Play log for playtests (MVP-DATA-01): kept on the machine; the tester presses "Export log" to
 * download this JSON and sends it by hand. Nothing is ever sent by the game.
 */
export const PLAYLOG_VERSION = 1;
export const PLAYLOG_MAX_EVENTS = 5000;
export const PLAYLOG_MAX_ERRORS = 50;

export interface PlayLogMatch {
  species?: FlySpecies;
  seed: number;
  role: 'human' | 'fly';
  difficulty: Difficulty;
  durationSeconds: number;
  /** Ticks and events are the sim's own: the same seed replays the same match. */
  events: Array<{ tick: number; type: string; data: Record<string, unknown> }>;
  frameTimeMs: { avg: number; p99: number; frames: number };
  summary: MatchSummary | null;
}

export interface PlayLog {
  version: number;
  matches: PlayLogMatch[];
  errors: Array<{ message: string; stack?: string }>;
}

export function emptyPlayLog(): PlayLog {
  return { version: PLAYLOG_VERSION, matches: [], errors: [] };
}

/** Events that would only add noise to a log (one per surface touch). */
const SKIP: ReadonlySet<string> = new Set(['HandImpact']);

export function logEvent(match: PlayLogMatch, e: SimEvent): void {
  if (SKIP.has(e.type) || match.events.length >= PLAYLOG_MAX_EVENTS) return;
  const { type, tick, ...data } = e as SimEvent & Record<string, unknown>;
  match.events.push({ tick, type, data });
}

export function logError(log: PlayLog, message: string, stack?: string): void {
  if (log.errors.length >= PLAYLOG_MAX_ERRORS) log.errors.shift();
  log.errors.push(stack === undefined ? { message } : { message, stack });
}

export function frameStats(times: readonly number[]): PlayLogMatch['frameTimeMs'] {
  if (times.length === 0) return { avg: 0, p99: 0, frames: 0 };
  const sorted = [...times].sort((a, b) => a - b);
  const avg = times.reduce((s, v) => s + v, 0) / times.length;
  return {
    avg: Math.round(avg * 100) / 100,
    p99: Math.round((sorted[Math.floor(sorted.length * 0.99)] ?? 0) * 100) / 100,
    frames: times.length,
  };
}

export function serializePlayLog(log: PlayLog): string {
  return JSON.stringify(log, null, 2);
}
