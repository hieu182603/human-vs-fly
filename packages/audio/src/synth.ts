import { type V3 } from '@hvf/core';
import { buzzParams, type BuzzInput } from './buzz.ts';
import { CHIME_GAIN, type ChimeNote } from './chime.ts';
import { KIND_DECAY, MATERIAL_SYNTH, type SoundCue } from './materials.ts';
import { VOICE_SETS, type VoiceEvent, type VoiceState } from './voice.ts';
import { AudioRng } from './voice.ts';

/**
 * Sound makers built on Web Audio nodes. Everything is synthesised (noise through filters,
 * oscillators), so the game ships no sound files and there is nothing to license; real recorded
 * sounds can replace a maker later without touching the engine. Needs an unlocked AudioContext.
 */

/** One second of white noise, made once and reused (looped or sliced) by every maker. */
export function makeNoise(ctx: AudioContext, seconds = 2): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  const rng = new AudioRng(0x9e3779b1);
  for (let i = 0; i < length; i++) data[i] = rng.next() * 2 - 1;
  return buffer;
}

function envelope(g: GainNode, now: number, peak: number, attack: number, decay: number): void {
  g.gain.cancelScheduledValues(now);
  g.gain.setValueAtTime(0.0001, now);
  g.gain.linearRampToValueAtTime(peak, now + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, now + attack + decay);
}

/** Starts noise through a filter and an envelope; returns the nodes' end time. */
function noiseBurst(
  ctx: AudioContext,
  noise: AudioBuffer,
  out: AudioNode,
  at: number,
  opts: {
    type: BiquadFilterType;
    hz: number;
    q: number;
    peak: number;
    attack: number;
    decay: number;
  },
): number {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = opts.type;
  f.frequency.value = opts.hz;
  f.Q.value = opts.q;
  const g = ctx.createGain();
  envelope(g, at, opts.peak, opts.attack, opts.decay);
  src.connect(f);
  f.connect(g);
  g.connect(out);
  src.start(at);
  src.stop(at + opts.attack + opts.decay + 0.05);
  return at + opts.attack + opts.decay;
}

function toneBurst(
  ctx: AudioContext,
  out: AudioNode,
  at: number,
  opts: {
    hz: number;
    hzEnd?: number;
    type: OscillatorType;
    peak: number;
    attack: number;
    decay: number;
  },
): void {
  const osc = ctx.createOscillator();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.hz, at);
  if (opts.hzEnd !== undefined)
    osc.frequency.exponentialRampToValueAtTime(opts.hzEnd, at + opts.attack + opts.decay);
  const g = ctx.createGain();
  envelope(g, at, opts.peak, opts.attack, opts.decay);
  osc.connect(g);
  g.connect(out);
  osc.start(at);
  osc.stop(at + opts.attack + opts.decay + 0.05);
}

/** Plays one collision cue (MVP-AUD-02). Returns how many sources it started. */
export function playCue(
  ctx: AudioContext,
  noise: AudioBuffer,
  out: AudioNode,
  cue: SoundCue,
): number {
  const m = MATERIAL_SYNTH[cue.material];
  const at = ctx.currentTime;
  const decay = m.decay * KIND_DECAY[cue.kind];
  let started = 1;
  noiseBurst(ctx, noise, out, at, {
    type: m.filter,
    hz: m.hz,
    q: m.q,
    peak: cue.gain,
    attack: 0.002,
    decay,
  });
  if (m.toneHz > 0) {
    toneBurst(ctx, out, at, {
      hz: m.toneHz,
      hzEnd: m.toneHz * 0.7,
      type: 'sine',
      peak: cue.gain * m.toneGain,
      attack: 0.002,
      decay,
    });
    started++;
  }
  if (cue.kind === 'break') {
    // Shards: a few late, quieter bursts.
    for (let i = 1; i <= 4; i++) {
      noiseBurst(ctx, noise, out, at + 0.05 * i + 0.013 * i * i, {
        type: 'highpass',
        hz: 3000 + 600 * i,
        q: 2,
        peak: cue.gain * 0.4,
        attack: 0.001,
        decay: 0.08,
      });
      started++;
    }
  }
  return started;
}

/** Plays a chime: a soft sine with a quiet octave above it. Returns how many sources it started. */
export function playChime(ctx: AudioContext, out: AudioNode, notes: readonly ChimeNote[]): number {
  for (const note of notes) {
    const at = ctx.currentTime + note.at;
    toneBurst(ctx, out, at, {
      hz: note.hz,
      type: 'sine',
      peak: CHIME_GAIN,
      attack: 0.005,
      decay: 0.28,
    });
    toneBurst(ctx, out, at, {
      hz: note.hz * 2,
      type: 'sine',
      peak: CHIME_GAIN * 0.35,
      attack: 0.005,
      decay: 0.14,
    });
  }
  return notes.length * 2;
}

/** The fly's buzz: two detuned oscillators through a filter and an HRTF panner at the fly. */
export class BuzzVoice {
  private readonly oscA: OscillatorNode;
  private readonly oscB: OscillatorNode;
  private readonly gain: GainNode;
  readonly panner: PannerNode;

  constructor(ctx: AudioContext, out: AudioNode) {
    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscB = ctx.createOscillator();
    this.oscB.type = 'triangle';
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1800;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.panner = ctx.createPanner();
    this.panner.panningModel = 'HRTF';
    this.panner.distanceModel = 'inverse';
    this.panner.refDistance = 0.3;
    this.panner.rolloffFactor = 1;
    this.oscA.connect(filter);
    this.oscB.connect(filter);
    filter.connect(this.gain);
    this.gain.connect(this.panner);
    this.panner.connect(out);
    this.oscA.start();
    this.oscB.start();
  }

  /** Moves the source onto the fly and sets pitch and level. Called every frame. */
  update(ctx: AudioContext, input: BuzzInput, listener: V3, listenerVel: V3): void {
    const p = buzzParams(input, listener, listenerVel);
    const now = ctx.currentTime;
    setPanner(this.panner, p.position);
    this.oscA.frequency.setTargetAtTime(p.hz, now, 0.03);
    this.oscB.frequency.setTargetAtTime(p.hz * 1.012, now, 0.03);
    this.gain.gain.setTargetAtTime(p.audible ? p.gain * 0.35 : 0, now, 0.05);
  }
}

export function setPanner(p: PannerNode, at: V3): void {
  p.positionX.value = at.x;
  p.positionY.value = at.y;
  p.positionZ.value = at.z;
}

/** Plays human voice events (breath, snore, grunts, pain) through a filter chain. */
export function playVoice(
  ctx: AudioContext,
  noise: AudioBuffer,
  out: AudioNode,
  event: VoiceEvent,
  state: VoiceState,
): void {
  const set = VOICE_SETS[state];
  const at = ctx.currentTime;
  switch (event) {
    case 'breath': {
      const half = 30 / set.breathsPerMinute;
      noiseBurst(ctx, noise, out, at, {
        type: 'bandpass',
        hz: set.breathHz,
        q: 0.7,
        peak: set.breathGain,
        attack: half * 0.45,
        decay: half * 0.5,
      });
      break;
    }
    case 'snore': {
      const half = 30 / set.breathsPerMinute;
      toneBurst(ctx, out, at, {
        hz: 62,
        hzEnd: 48,
        type: 'sawtooth',
        peak: set.breathGain * 0.8,
        attack: half * 0.5,
        decay: half * 0.6,
      });
      noiseBurst(ctx, noise, out, at, {
        type: 'lowpass',
        hz: 380,
        q: 0.6,
        peak: set.breathGain,
        attack: half * 0.5,
        decay: half * 0.6,
      });
      break;
    }
    case 'pain':
      toneBurst(ctx, out, at, {
        hz: 360,
        hzEnd: 190,
        type: 'sawtooth',
        peak: 0.35,
        attack: 0.02,
        decay: 0.35,
      });
      break;
    default: {
      // sigh, mumble, growl, roar: a low voiced tone with noise, longer and louder by level.
      const g = set.grunt;
      const hz = g?.hz ?? 120;
      const gain = g?.gain ?? 0.2;
      const len = event === 'roar' ? 0.9 : event === 'growl' ? 0.6 : 0.4;
      toneBurst(ctx, out, at, {
        hz,
        hzEnd: hz * 0.8,
        type: 'sawtooth',
        peak: gain,
        attack: 0.05,
        decay: len,
      });
      noiseBurst(ctx, noise, out, at, {
        type: 'lowpass',
        hz: 500,
        q: 0.5,
        peak: gain * 0.5,
        attack: 0.05,
        decay: len,
      });
    }
  }
}
