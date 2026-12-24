import {
  SNAPSHOT_AGENT_STRIDE,
  SNAPSHOT_HEADER,
  poseCounts,
  readPoseBody,
  readPoseFly,
  v3,
  type SimEvent,
  type V3,
} from '@hvf/core';
import {
  VOICE_STATES,
  voiceStateForPosture,
  velocityFrom,
  type AudioBus,
  type AudioEngine,
  type BuzzInput,
  type VoiceState,
} from '@hvf/audio';

import { annoyanceLevelIndex, type VolumeBus } from '@hvf/sim/rules';

/** FLY_MODES index of a dead fly (@hvf/flight). */
const FLY_DEAD = 4;

/** What the host needs from the engine, so tests can pass a recording stand-in. */
export type AudioLike = Pick<
  AudioEngine,
  | 'started'
  | 'unlock'
  | 'setListener'
  | 'updateBuzz'
  | 'setVoicePosition'
  | 'setVoiceState'
  | 'setPaused'
  | 'onEvent'
  | 'chime'
  | 'chime'
  | 'update'
  | 'setBusVolumeDb'
  | 'setBusMuted'
>;

export interface AudioFrame {
  readonly dtSeconds: number;
  /** Interpolated agent snapshot and pose buffer the renderer is drawing. */
  readonly agents: Float32Array;
  readonly pose: Float32Array;
  /** Camera (the ears): position and the direction it faces. */
  readonly ear: V3;
  readonly forward: V3;
  /** Head of the first human, for the voice. */
  readonly humanHead: V3;
  readonly inMatch: boolean;
  readonly humanPlayer?: boolean;
  readonly paused: boolean;
}

/** Fly state for the buzz from the buffers; undefined when there is no fly. */
export function flyAudioInput(
  agents: Float32Array,
  pose: Float32Array,
  prev: V3 | undefined,
  dtSeconds: number,
): { input: BuzzInput; position: V3 } | undefined {
  if (pose.length === 0 || poseCounts(pose).flies === 0) return undefined;
  const f = readPoseFly(pose, 0);
  const n = agents[1] ?? 0;
  for (let i = 0; i < n; i++) {
    const o = SNAPSHOT_HEADER + i * SNAPSHOT_AGENT_STRIDE;
    if (agents[o] !== f.agent) continue;
    const position = v3(agents[o + 2] ?? 0, agents[o + 3] ?? 0, agents[o + 4] ?? 0);
    return {
      position,
      input: {
        position,
        velocity: prev ? velocityFrom(prev, position, dtSeconds) : v3(0, 0, 0),
        loudness: f.loudness,
        alive: f.mode !== FLY_DEAD,
      },
    };
  }
  return undefined;
}

/** A covered human goes back to sleep even after Rage. A player starts awake in bed. */
export function humanVoiceState(
  pose: Float32Array,
  level?: VoiceState,
  humanPlayer = false,
): VoiceState {
  if (pose.length === 0 || poseCounts(pose).bodies === 0) return 'calm';
  const body = readPoseBody(pose, 0);
  if (body.covered) return 'sleeping';
  if (humanPlayer) return level ?? 'calm';
  return voiceStateForPosture(body.to, level);
}

/**
 * Connects the audio engine to the page (MVP-AUD-01..04): unlocks on the first click, key or
 * touch, then every frame moves the buzz onto the fly, the ears onto the camera and runs the
 * voice and ambience. Sim events become impact sounds.
 */
/** Settings name the ambience bus 'ambient'; the engine calls it 'ambience'. */
const ENGINE_BUS: Record<VolumeBus, AudioBus> = {
  master: 'master',
  music: 'music',
  sfx: 'sfx',
  ambient: 'ambience',
  ui: 'ui',
};

/** Settings volume 0..1 as decibels for the engine; 0 is reported as muted instead. */
export function volumeToDb(volume: number): number {
  return 20 * Math.log10(Math.max(volume, 1e-4));
}

export class AudioHost {
  private prevFly: V3 | undefined;
  private lastPaused = false;
  private level: VoiceState = 'calm';

  private readonly engine: AudioLike;

  constructor(engine: AudioLike) {
    this.engine = engine;
  }

  /** Registers the first-gesture unlock. Call once at start-up. */
  listenForGesture(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>): void {
    const unlock = (): void => {
      void this.engine.unlock().then(
        () => {
          for (const type of ['pointerdown', 'keydown', 'touchstart'])
            target.removeEventListener(type, unlock);
        },
        () => undefined,
      );
    };
    for (const type of ['pointerdown', 'keydown', 'touchstart'])
      target.addEventListener(type, unlock);
  }

  onEvents(events: readonly SimEvent[]): void {
    for (const e of events) {
      if (e.type === 'MatchStarted') this.resetMatch();
      if (e.type === 'AnnoyanceChanged' && e.human === 0) {
        // Index zero is sleep. The remaining states follow the five HUD thresholds.
        this.level = VOICE_STATES[1 + annoyanceLevelIndex(e.total)] ?? 'calm';
      }
      this.engine.onEvent(e);
    }
  }

  /** The bell of the player's own combo or finished prank (MVP-MATCH-06). */
  chime(kind: 'combo' | 'prank', level?: number): void {
    this.engine.chime(kind, level);
  }

  /** Applies the Settings volume sliders (MVP-UI-04). Safe before unlock: the engine keeps them. */
  applyVolumes(volume: Readonly<Record<VolumeBus, number>>): void {
    for (const bus of Object.keys(ENGINE_BUS) as VolumeBus[]) {
      const v = volume[bus];
      this.engine.setBusMuted(ENGINE_BUS[bus], v <= 0);
      if (v > 0) this.engine.setBusVolumeDb(ENGINE_BUS[bus], volumeToDb(v));
    }
  }

  resetMatch(): void {
    this.level = 'calm';
    this.prevFly = undefined;
  }

  frame(f: AudioFrame): void {
    if (!this.engine.started) return;
    if (f.paused !== this.lastPaused) {
      this.lastPaused = f.paused;
      this.engine.setPaused(f.paused);
    }
    this.engine.setListener(f.ear, f.forward);
    const fly = flyAudioInput(f.agents, f.pose, this.prevFly, f.dtSeconds);
    this.prevFly = fly?.position;
    // The buzz only plays in a match; the menu background has the room tone alone.
    if (fly && f.inMatch) this.engine.updateBuzz(fly.input);
    else if (fly) this.engine.updateBuzz({ ...fly.input, loudness: 0 });
    this.engine.setVoicePosition(f.humanHead);
    this.engine.setVoiceState(
      humanVoiceState(f.pose, f.inMatch ? this.level : 'calm', f.humanPlayer),
    );
    this.engine.update(f.dtSeconds);
  }
}
