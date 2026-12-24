import { v3, type SimEvent, type V3 } from '@hvf/core';
import { AmbienceScheduler, type AmbienceEvent } from './ambience.ts';
import { type BuzzInput } from './buzz.ts';
import { chimeNotes } from './chime.ts';
import { AUDIO_BUSES, DEFAULT_BUS_DB, PAUSE_FADE_SECONDS, dbToGain, type AudioBus } from './mix.ts';
import {
  cueForEvent,
  surfaceMaterialTable,
  type SoundCue,
  type SurfaceMaterialTable,
  type SurfaceSoundSource,
} from './materials.ts';
import { BuzzVoice, makeNoise, playChime, playCue, playVoice, setPanner } from './synth.ts';
import { VoiceScheduler, type VoiceEvent, type VoiceState } from './voice.ts';

export interface EngineOptions {
  /** Makes the AudioContext; tests pass a fake, the browser default is `new AudioContext`. */
  readonly createContext?: () => AudioContext;
}

/**
 * Web Audio engine (TDD 1.1). Browsers only allow an AudioContext after a user gesture, so
 * nothing is created until unlock(); before that every call is a no-op (MVP-AUD-04).
 *
 * Graph: sources -> bus (master, music, sfx, ambience, ui) -> master -> pause fade -> output.
 */
export class AudioEngine {
  private ctx: AudioContext | undefined;
  private readonly buses = new Map<AudioBus, GainNode>();
  private surfaces: SurfaceMaterialTable = new Map();
  private readonly userDb = new Map<AudioBus, number>(
    AUDIO_BUSES.map((b) => [b, DEFAULT_BUS_DB[b]] as const),
  );
  private readonly muted = new Set<AudioBus>();
  private pauseGain: GainNode | undefined;
  private noise: AudioBuffer | undefined;
  private buzz: BuzzVoice | undefined;
  private paused = false;
  private readonly voice = new VoiceScheduler();
  private readonly ambience = new AmbienceScheduler();
  private voicePanner: PannerNode | undefined;
  private listenerPos: V3 = v3(0, 0, 0);
  private listenerVel: V3 = v3(0, 0, 0);
  private readonly createContext: () => AudioContext;
  /** Number of sounds started since unlock, for tests and the debug line. */
  soundsStarted = 0;

  constructor(options: EngineOptions = {}) {
    this.createContext =
      options.createContext ?? (() => new AudioContext({ latencyHint: 'interactive' }));
  }

  get started(): boolean {
    return this.ctx !== undefined;
  }

  /** Call from a click or key handler. Safe to call again; later calls only resume. */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const ctx = this.createContext();
      this.ctx = ctx;
      const pause = ctx.createGain();
      pause.connect(ctx.destination);
      this.pauseGain = pause;
      const master = ctx.createGain();
      master.connect(pause);
      this.buses.set('master', master);
      for (const bus of AUDIO_BUSES) {
        if (bus === 'master') continue;
        const g = ctx.createGain();
        g.connect(master);
        this.buses.set(bus, g);
      }
      for (const bus of AUDIO_BUSES) this.applyBus(bus);
      this.noise = makeNoise(ctx);
      this.buzz = new BuzzVoice(ctx, this.buses.get('sfx') as GainNode);
      this.voicePanner = ctx.createPanner();
      this.voicePanner.panningModel = 'HRTF';
      this.voicePanner.refDistance = 0.5;
      this.voicePanner.connect(this.buses.get('sfx') as GainNode);
      this.startFan(ctx);
    }
    await this.ctx.resume();
  }

  private applyBus(bus: AudioBus): void {
    const node = this.buses.get(bus);
    if (!node) return;
    const db = this.userDb.get(bus) ?? 0;
    node.gain.value = this.muted.has(bus) ? 0 : dbToGain(db);
  }

  /** The map's surface materials, so impacts sound like what was hit (MVP-AUD-02). */
  setSurfaces(surfaces: readonly SurfaceSoundSource[]): void {
    this.surfaces = surfaceMaterialTable(surfaces);
  }

  setBusVolumeDb(bus: AudioBus, db: number): void {
    this.userDb.set(bus, db);
    this.applyBus(bus);
  }

  setBusMuted(bus: AudioBus, muted: boolean): void {
    if (muted) this.muted.add(bus);
    else this.muted.delete(bus);
    this.applyBus(bus);
  }

  /** Current gain of a bus node (0 when muted); undefined before unlock. */
  busGain(bus: AudioBus): number | undefined {
    return this.buses.get(bus)?.gain.value;
  }

  /** Fades everything out when the game pauses and back in when it resumes. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!this.ctx || !this.pauseGain) return;
    this.pauseGain.gain.setTargetAtTime(
      paused ? 0 : 1,
      this.ctx.currentTime,
      PAUSE_FADE_SECONDS / 3,
    );
  }

  /** The ears: where the listener is and which way it faces (the active camera). */
  setListener(position: V3, forward: V3, velocity: V3 = v3(0, 0, 0)): void {
    this.listenerPos = position;
    this.listenerVel = velocity;
    const l = this.ctx?.listener;
    if (!l) return;
    if (l.positionX) {
      l.positionX.value = position.x;
      l.positionY.value = position.y;
      l.positionZ.value = position.z;
      l.forwardX.value = forward.x;
      l.forwardY.value = forward.y;
      l.forwardZ.value = forward.z;
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    }
  }

  /** Moves the buzz onto the fly this frame and sets its pitch and level. */
  updateBuzz(input: BuzzInput): void {
    if (!this.ctx || !this.buzz) return;
    this.buzz.update(this.ctx, input, this.listenerPos, this.listenerVel);
  }

  /** Where the human's voice comes from (the head); the human's own voice is at the listener. */
  setVoicePosition(at: V3): void {
    if (this.voicePanner) setPanner(this.voicePanner, at);
  }

  setVoiceState(state: VoiceState): void {
    this.voice.setState(state);
  }

  /** Plays what a sim event sounds like, if anything. Returns the cue played. */
  onEvent(event: SimEvent): SoundCue | null {
    if (event.type === 'HandPain' || event.type === 'SelfSlap') this.playVoiceEvent('pain');
    const cue = cueForEvent(event, this.surfaces);
    if (cue) this.playCue(cue);
    return cue;
  }

  playCue(cue: SoundCue): void {
    if (!this.ctx || !this.noise) return;
    const out = this.buses.get(cue.bus);
    if (!out) return;
    this.soundsStarted += playCue(this.ctx, this.noise, out, cue);
  }

  /** The bell of the player's own combo or finished prank. */
  chime(kind: 'combo' | 'prank', level = 1): void {
    const out = this.buses.get('ui');
    if (!this.ctx || !out) return;
    this.soundsStarted += playChime(this.ctx, out, chimeNotes(kind, level));
  }

  private playVoiceEvent(event: VoiceEvent): void {
    if (!this.ctx || !this.noise || !this.voicePanner) return;
    playVoice(this.ctx, this.noise, this.voicePanner, event, this.voice.state);
    this.soundsStarted++;
  }

  /** Per frame: runs the voice and ambience schedulers. dt in seconds of real time. */
  update(dt: number): void {
    if (!this.ctx || this.paused) return;
    for (const e of this.voice.update(dt)) this.playVoiceEvent(e);
    for (const e of this.ambience.update(dt)) this.playAmbience(e);
  }

  private startFan(ctx: AudioContext): void {
    if (!this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 320;
    const g = ctx.createGain();
    g.gain.value = 0.5;
    src.connect(f);
    f.connect(g);
    g.connect(this.buses.get('ambience') as GainNode);
    src.start();
  }

  private playAmbience(event: AmbienceEvent): void {
    const ctx = this.ctx;
    const out = this.buses.get('ambience');
    if (!ctx || !this.noise || !out) return;
    const at = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    if (event === 'car') {
      // A car far away: low rumble swelling and fading over a few seconds.
      f.type = 'lowpass';
      f.frequency.setValueAtTime(180, at);
      f.frequency.linearRampToValueAtTime(420, at + 3);
      f.frequency.linearRampToValueAtTime(160, at + 6.5);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(0.5, at + 3);
      g.gain.linearRampToValueAtTime(0.0001, at + 6.5);
      src.connect(f);
      f.connect(g);
      g.connect(out);
      src.start(at);
      src.stop(at + 6.6);
    } else {
      // Clock: a short dry click, the tock a little lower.
      f.type = 'bandpass';
      f.frequency.value = event === 'tick' ? 2600 : 2000;
      f.Q.value = 6;
      g.gain.setValueAtTime(0.35, at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.03);
      src.connect(f);
      f.connect(g);
      g.connect(out);
      src.start(at);
      src.stop(at + 0.05);
    }
    this.soundsStarted++;
  }

  async dispose(): Promise<void> {
    await this.ctx?.close();
    this.ctx = undefined;
    this.buses.clear();
    this.buzz = undefined;
    this.noise = undefined;
    this.pauseGain = undefined;
    this.voicePanner = undefined;
  }
}
