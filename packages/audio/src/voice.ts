/**
 * The human's voice (MVP-AUD-03): breathing, snoring, grunts and cries of pain, no words, so
 * nothing needs translating. Each emotion level has its own set, and breathing speeds up with
 * the anger. The levels mirror EMOTION_LEVELS of @hvf/ai-human plus a sleeping state.
 */
export const VOICE_STATES = ['sleeping', 'calm', 'irritated', 'annoyed', 'angry', 'rage'] as const;
export type VoiceState = (typeof VOICE_STATES)[number];

export type GruntKind = 'sigh' | 'mumble' | 'growl' | 'roar';

export interface VoiceSet {
  readonly breathsPerMinute: number;
  readonly breathGain: number;
  /** Centre of the breath's filter, Hz (a tight, angry breath is brighter). */
  readonly breathHz: number;
  /** Sleeping: the breath is a snore. */
  readonly snore: boolean;
  readonly grunt: null | {
    readonly kind: GruntKind;
    /** Seconds between grunts, min and max. */
    readonly every: readonly [number, number];
    readonly hz: number;
    readonly gain: number;
  };
}

export const VOICE_SETS: Readonly<Record<VoiceState, VoiceSet>> = {
  sleeping: { breathsPerMinute: 12, breathGain: 0.07, breathHz: 500, snore: true, grunt: null },
  calm: { breathsPerMinute: 14, breathGain: 0.08, breathHz: 600, snore: false, grunt: null },
  irritated: {
    breathsPerMinute: 18,
    breathGain: 0.12,
    breathHz: 700,
    snore: false,
    grunt: { kind: 'sigh', every: [12, 20], hz: 160, gain: 0.15 },
  },
  annoyed: {
    breathsPerMinute: 24,
    breathGain: 0.16,
    breathHz: 800,
    snore: false,
    grunt: { kind: 'mumble', every: [8, 14], hz: 140, gain: 0.22 },
  },
  angry: {
    breathsPerMinute: 32,
    breathGain: 0.22,
    breathHz: 900,
    snore: false,
    grunt: { kind: 'growl', every: [5, 9], hz: 110, gain: 0.3 },
  },
  rage: {
    breathsPerMinute: 44,
    breathGain: 0.3,
    breathHz: 1100,
    snore: false,
    grunt: { kind: 'roar', every: [3, 6], hz: 90, gain: 0.45 },
  },
};

export type VoiceEvent = 'breath' | 'snore' | GruntKind | 'pain';

/** Small deterministic generator (the audio is not part of the sim, but tests want repeatable timing). */
export class AudioRng {
  private s: number;
  constructor(seed = 0x2f6e2b1) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    // xorshift32
    let x = this.s;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    this.s = x;
    return x / 0x100000000;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
}

/**
 * Decides, frame by frame, which voice sound starts next. It does not make sound by itself: the
 * engine plays what it returns, so the timing can be tested in Node.
 */
export class VoiceScheduler {
  state: VoiceState = 'calm';
  private breathTimer = 0;
  private gruntTimer = 0;
  private readonly rng: AudioRng;

  constructor(rng = new AudioRng()) {
    this.rng = rng;
    this.gruntTimer = 0;
  }

  setState(state: VoiceState): void {
    if (state === this.state) return;
    this.state = state;
    const set = VOICE_SETS[state];
    // A new level starts its own rhythm soon instead of finishing the old pace.
    this.breathTimer = Math.min(this.breathTimer, 60 / set.breathsPerMinute);
    this.gruntTimer = set.grunt ? this.rng.range(set.grunt.every[0], set.grunt.every[1]) : 0;
  }

  /** Advances dt seconds and returns the sounds that start in it, in order. */
  update(dt: number): VoiceEvent[] {
    const out: VoiceEvent[] = [];
    const set = VOICE_SETS[this.state];
    this.breathTimer -= dt;
    while (this.breathTimer <= 0) {
      out.push(set.snore ? 'snore' : 'breath');
      this.breathTimer += 60 / set.breathsPerMinute;
    }
    if (set.grunt) {
      this.gruntTimer -= dt;
      if (this.gruntTimer <= 0) {
        out.push(set.grunt.kind);
        this.gruntTimer = this.rng.range(set.grunt.every[0], set.grunt.every[1]);
      }
    }
    return out;
  }
}

export function voiceStateForPosture(posture: string, level: VoiceState | undefined): VoiceState {
  if (level && level !== 'calm') return level;
  return posture === 'lying' ? 'sleeping' : 'calm';
}
