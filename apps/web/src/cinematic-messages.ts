import type { Clip, CinematicSettingValue } from '@hvf/cinematic';

/**
 * Messages for cinematics, kept apart from the sim protocol (@hvf/sim) so the cinematic work
 * does not edit it. The worker sends a clip when a trigger event has its replay window ready;
 * the main thread tells the worker the player's setting before a match starts.
 */
export interface ClipMessage {
  readonly type: 'clip';
  readonly seed: number;
  readonly clip: Clip;
}

export interface CinematicSettingMessage {
  readonly type: 'cinematic-setting';
  readonly setting: CinematicSettingValue;
}

export function isClipMessage(m: { readonly type: string }): m is ClipMessage {
  return m.type === 'clip';
}

/** Every array buffer inside a clip, to transfer instead of copy. */
export function clipBuffers(clip: Clip): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (const f of clip.frames)
    out.push(f.agents.buffer as ArrayBuffer, f.pose.buffer as ArrayBuffer);
  return out;
}
