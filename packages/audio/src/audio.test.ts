import { describe, expect, it } from 'vitest';
import type { SimEvent } from '@hvf/core';
import { v3 } from '@hvf/core';
import { BEDROOM_GRAYBOX } from '../../maps/src/index.ts';
import {
  AUDIO_BUSES,
  AmbienceScheduler,
  AudioEngine,
  BUZZ_HZ_MAX,
  BUZZ_HZ_MIN,
  DEFAULT_BUS_DB,
  KIND_DECAY,
  MATERIAL_SYNTH,
  SOUND_MATERIALS,
  VOICE_SETS,
  VOICE_STATES,
  VoiceScheduler,
  buzzBaseHz,
  buzzParams,
  chimeNotes,
  cueForEvent,
  dbToGain,
  dopplerRatio,
  impactGain,
  materialOf,
  surfaceMaterialTable,
  velocityFrom,
} from './index.ts';

/** Just enough of the Web Audio API to run the engine in Node and look at what it does. */
class FakeParam {
  value = 0;
  targets: { value: number; at: number }[] = [];
  setValueAtTime(v: number): this {
    this.value = v;
    return this;
  }
  linearRampToValueAtTime(v: number): this {
    this.value = v;
    return this;
  }
  exponentialRampToValueAtTime(v: number): this {
    this.value = v;
    return this;
  }
  setTargetAtTime(v: number, at: number): this {
    this.targets.push({ value: v, at });
    this.value = v;
    return this;
  }
  cancelScheduledValues(): this {
    return this;
  }
}

class FakeNode {
  connections: unknown[] = [];
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  positionX = new FakeParam();
  positionY = new FakeParam();
  positionZ = new FakeParam();
  started = 0;
  type = '';
  buffer: unknown = null;
  loop = false;
  panningModel = '';
  distanceModel = '';
  refDistance = 1;
  rolloffFactor = 1;
  connect(n: unknown): unknown {
    this.connections.push(n);
    return n;
  }
  start(): void {
    this.started++;
  }
  stop(): void {}
}

class FakeContext {
  static created = 0;
  currentTime = 0;
  sampleRate = 8000;
  state = 'suspended';
  destination = new FakeNode();
  listener = {
    positionX: new FakeParam(),
    positionY: new FakeParam(),
    positionZ: new FakeParam(),
    forwardX: new FakeParam(),
    forwardY: new FakeParam(),
    forwardZ: new FakeParam(),
    upX: new FakeParam(),
    upY: new FakeParam(),
    upZ: new FakeParam(),
  };
  nodes: FakeNode[] = [];
  sources: FakeNode[] = [];
  constructor() {
    FakeContext.created++;
  }
  private make(): FakeNode {
    const n = new FakeNode();
    this.nodes.push(n);
    return n;
  }
  createGain = (): FakeNode => this.make();
  createBiquadFilter = (): FakeNode => this.make();
  createPanner = (): FakeNode => this.make();
  createOscillator = (): FakeNode => {
    const n = this.make();
    this.sources.push(n);
    return n;
  };
  createBufferSource = (): FakeNode => {
    const n = this.make();
    this.sources.push(n);
    return n;
  };
  createBuffer(_c: number, length: number): { getChannelData: () => Float32Array } {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

function engine(): { e: AudioEngine; ctx: () => FakeContext } {
  let made: FakeContext | undefined;
  const e = new AudioEngine({
    createContext: () => {
      made = new FakeContext();
      return made as unknown as AudioContext;
    },
  });
  return {
    e,
    ctx: () => {
      if (!made) throw new Error('no context yet');
      return made;
    },
  };
}

describe('mix buses (MVP-AUD-04)', () => {
  it('has the five buses of the spec and a starting level for each', () => {
    expect([...AUDIO_BUSES]).toEqual(['master', 'music', 'sfx', 'ambience', 'ui']);
    for (const b of AUDIO_BUSES) expect(Number.isFinite(DEFAULT_BUS_DB[b])).toBe(true);
  });

  it('converts decibels to linear gain', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(dbToGain(-20)).toBeCloseTo(0.1, 9);
  });

  it('makes no sound and creates no AudioContext before the first gesture', async () => {
    FakeContext.created = 0;
    const { e } = engine();
    expect(e.started).toBe(false);
    e.setListener(v3(0, 1, 0), v3(0, 0, -1));
    e.updateBuzz({ position: v3(1, 1, 1), velocity: v3(0, 0, 0), loudness: 0.8, alive: true });
    e.onEvent({
      type: 'HandImpact',
      tick: 1,
      human: 0,
      hand: 'left',
      surfaceId: 'floor',
      speed: 3,
    });
    e.update(1);
    expect(FakeContext.created).toBe(0);
    expect(e.soundsStarted).toBe(0);
    await e.unlock();
    expect(FakeContext.created).toBe(1);
    expect(e.started).toBe(true);
  });

  it('sets and mutes each bus on its own', async () => {
    const { e } = engine();
    await e.unlock();
    e.setBusVolumeDb('sfx', -12);
    expect(e.busGain('sfx')).toBeCloseTo(dbToGain(-12), 9);
    e.setBusMuted('music', true);
    expect(e.busGain('music')).toBe(0);
    expect(e.busGain('sfx')).toBeCloseTo(dbToGain(-12), 9);
    e.setBusMuted('music', false);
    expect(e.busGain('music')).toBeCloseTo(dbToGain(DEFAULT_BUS_DB.music), 9);
  });

  it('fades everything out on pause and back in on resume', async () => {
    const { e, ctx } = engine();
    await e.unlock();
    e.setPaused(true);
    const fade = ctx().nodes.find((n) => n.gain.targets.length > 0);
    expect(fade?.gain.targets.at(-1)?.value).toBe(0);
    e.setPaused(false);
    expect(fade?.gain.targets.at(-1)?.value).toBe(1);
  });

  it('stops scheduling voice and ambience while paused', async () => {
    const { e } = engine();
    await e.unlock();
    e.setPaused(true);
    const before = e.soundsStarted;
    e.update(30);
    expect(e.soundsStarted).toBe(before);
    e.setPaused(false);
    e.update(30);
    expect(e.soundsStarted).toBeGreaterThan(before);
  });
});

describe('MVP-AUD-01 3D buzz', () => {
  const still = v3(0, 0, 0);

  it('puts the source exactly on the fly and the listener on the camera, every frame', async () => {
    const { e, ctx } = engine();
    await e.unlock();
    const buzzPanner = ctx().nodes.find((n) => n.panningModel === 'HRTF');
    expect(buzzPanner?.distanceModel).toBe('inverse');
    for (let i = 0; i < 60; i++) {
      const fly = v3(0.5 + i * 0.01, 1.2 - i * 0.005, -1 + i * 0.02);
      const eye = v3(-0.3, 1.1 + i * 0.001, 0.4);
      e.setListener(eye, v3(0, 0, -1));
      e.updateBuzz({ position: fly, velocity: still, loudness: 0.5, alive: true });
      expect(buzzPanner?.positionX.value).toBe(fly.x);
      expect(buzzPanner?.positionY.value).toBe(fly.y);
      expect(buzzPanner?.positionZ.value).toBe(fly.z);
      expect(ctx().listener.positionX.value).toBe(eye.x);
      expect(ctx().listener.positionY.value).toBe(eye.y);
      expect(ctx().listener.forwardZ.value).toBe(-1);
    }
  });

  it('raises the pitch with wing thrust and stays inside the wing-beat range', () => {
    expect(buzzBaseHz(0.25)).toBe(BUZZ_HZ_MIN);
    expect(buzzBaseHz(0.8)).toBe(BUZZ_HZ_MAX);
    expect(buzzBaseHz(0.5)).toBeGreaterThan(buzzBaseHz(0.3));
    expect(buzzBaseHz(0)).toBe(BUZZ_HZ_MIN);
    expect(buzzBaseHz(2)).toBe(BUZZ_HZ_MAX);
  });

  it('shifts the pitch up when the fly comes at the listener and down when it leaves', () => {
    const ear = v3(0, 1, 0);
    const ahead = v3(0, 1, -1);
    const toward = dopplerRatio(ear, still, ahead, v3(0, 0, 2));
    const away = dopplerRatio(ear, still, ahead, v3(0, 0, -2));
    expect(toward).toBeGreaterThan(1);
    expect(away).toBeLessThan(1);
    expect(dopplerRatio(ear, still, ahead, still)).toBe(1);
    // Sideways motion does not shift the pitch.
    expect(dopplerRatio(ear, still, ahead, v3(2, 0, 0))).toBeCloseTo(1, 12);
    // A listener walking toward the fly also hears it rise.
    expect(dopplerRatio(ear, v3(0, 0, -1.2), ahead, still)).toBeGreaterThan(1);
  });

  it('is silent when the fly sits still or is dead, audible and louder with thrust otherwise', () => {
    const base = { position: v3(1, 1, 1), velocity: still };
    const ear = v3(0, 1, 0);
    expect(buzzParams({ ...base, loudness: 0, alive: true }, ear, still).audible).toBe(false);
    expect(buzzParams({ ...base, loudness: 0.8, alive: false }, ear, still).audible).toBe(false);
    const quiet = buzzParams({ ...base, loudness: 0.3, alive: true }, ear, still);
    const loud = buzzParams({ ...base, loudness: 0.8, alive: true }, ear, still);
    expect(quiet.audible && loud.audible).toBe(true);
    expect(loud.gain).toBeGreaterThan(quiet.gain);
    expect(loud.hz).toBeGreaterThan(quiet.hz);
  });

  it('derives velocity from two positions', () => {
    const v = velocityFrom(v3(0, 0, 0), v3(0.02, 0, -0.01), 0.01);
    expect(v.x).toBeCloseTo(2, 9);
    expect(v.z).toBeCloseTo(-1, 9);
    expect(velocityFrom(v3(1, 1, 1), v3(2, 2, 2), 0)).toEqual(v3(0, 0, 0));
  });
});

describe('MVP-AUD-02 impact sounds by material', () => {
  it('gives every surface of the bedroom a material and every material a sound', () => {
    const used = new Set<string>();
    const table = surfaceMaterialTable(BEDROOM_GRAYBOX.surfaces);
    for (const s of BEDROOM_GRAYBOX.surfaces) {
      // The map names the material itself; hardness is only the fallback for unnamed surfaces.
      expect(s.material, s.id).toBeDefined();
      const m = materialOf(s.id, table, s.hardness);
      expect(materialOf(s.id, table, s.hardness === 'hard' ? 'soft' : 'hard')).toBe(m);
      used.add(m);
    }
    for (const m of SOUND_MATERIALS) {
      expect(MATERIAL_SYNTH[m].decay).toBeGreaterThan(0);
      expect(MATERIAL_SYNTH[m].hz).toBeGreaterThan(0);
    }
    // The room uses wood, wall, fabric, plastic and glass; leather is skin (face, hands).
    expect([...used].sort()).toEqual(['fabric', 'glass', 'plastic', 'wall', 'wood']);
    expect(materialOf('face:0')).toBe('leather');
    expect(materialOf('unknown-thing', table, 'soft')).toBe('fabric');
    expect(materialOf('unknown-thing', table, 'hard')).toBe('wall');
    expect(surfaceMaterialTable([{ id: 'rug', hardness: 'soft' }]).get('rug')).toBe('fabric');
  });

  it('never leaves a collision silent: a cue with gain above zero for every impact event', () => {
    const events: SimEvent[] = [
      {
        type: 'HandImpact',
        tick: 1,
        human: 0,
        hand: 'left',
        surfaceId: 'nightstand-left',
        speed: 0.01,
      },
      { type: 'HandImpact', tick: 1, human: 0, hand: 'right', surfaceId: 'blanket', speed: 9 },
      { type: 'HitConfirmed', tick: 1, attacker: 0, victim: 1, rule: 'pinned' },
      { type: 'SelfSlap', tick: 1, human: 0, hand: 'left', speed: 3 },
      { type: 'Clap', tick: 1, human: 0, speed: 4 },
      { type: 'PropBroken', tick: 1, prop: 'glass', damage: 50 },
      { type: 'PropBroken', tick: 1, prop: 'lamp', damage: 150 },
      { type: 'PropBroken', tick: 1, prop: 'mobile', damage: 200 },
      { type: 'FlyLanded', tick: 1, fly: 1, surfaceId: 'curtain' },
      { type: 'FlyStunned', tick: 1, fly: 1, cause: 'soft' },
      { type: 'FlyCaught', tick: 1, fly: 1, human: 0, hand: 'left' },
      { type: 'FlyThrown', tick: 1, fly: 1 },
      { type: 'LightChanged', tick: 1, light: 'ceiling', on: true, human: 0 },
    ];
    for (const ev of events) {
      const cue = cueForEvent(ev);
      expect(cue, ev.type).not.toBeNull();
      expect(cue?.gain).toBeGreaterThan(0);
    }
    expect(cueForEvent({ type: 'MatchStarted', tick: 1 })).toBeNull();
  });

  it('plays harder strikes louder, from a tap up to full level', () => {
    expect(impactGain(0)).toBeGreaterThan(0);
    expect(impactGain(2)).toBeGreaterThan(impactGain(0.5));
    expect(impactGain(10)).toBe(1);
    expect(impactGain(50)).toBe(1);
    const soft = cueForEvent({
      type: 'HandImpact',
      tick: 1,
      human: 0,
      hand: 'left',
      surfaceId: 'floor',
      speed: 1,
    });
    const hard = cueForEvent({
      type: 'HandImpact',
      tick: 1,
      human: 0,
      hand: 'left',
      surfaceId: 'floor',
      speed: 8,
    });
    expect(hard?.gain).toBeGreaterThan(soft?.gain ?? 1);
  });

  it('breaking glass rings longer than a tap and picks glass for glass props', () => {
    expect(KIND_DECAY.break).toBeGreaterThan(KIND_DECAY.tap);
    expect(cueForEvent({ type: 'PropBroken', tick: 1, prop: 'glass', damage: 50 })).toMatchObject({
      kind: 'break',
      material: 'glass',
    });
    expect(cueForEvent({ type: 'PropBroken', tick: 1, prop: 'mobile', damage: 200 })).toMatchObject(
      {
        kind: 'thud',
        material: 'plastic',
      },
    );
  });

  it('starts real sources when an impact event plays, and a light switch goes on the UI bus', async () => {
    const { e, ctx } = engine();
    await e.unlock();
    const before = ctx().sources.length;
    const cue = e.onEvent({ type: 'PropBroken', tick: 1, prop: 'glass', damage: 50 });
    expect(cue?.bus).toBe('sfx');
    // Glass: a noise burst, a ring and four shards.
    expect(ctx().sources.length - before).toBe(6);
    expect(
      e.onEvent({ type: 'LightChanged', tick: 2, light: 'ceiling', on: true, human: 0 })?.bus,
    ).toBe('ui');
  });
});

describe('MVP-AUD-03 human voice', () => {
  /** Breaths per minute seen over 5 simulated minutes. */
  function breathsPerMinute(state: (typeof VOICE_STATES)[number]): number {
    const v = new VoiceScheduler();
    v.setState(state);
    let n = 0;
    for (let t = 0; t < 300 * 60; t++)
      for (const ev of v.update(1 / 60)) if (ev === 'breath' || ev === 'snore') n++;
    return n / 5;
  }

  it('gives each emotion level its own voice set', () => {
    const keys = new Set(VOICE_STATES.map((s) => JSON.stringify(VOICE_SETS[s])));
    expect(keys.size).toBe(VOICE_STATES.length);
    expect(VOICE_SETS.sleeping.snore).toBe(true);
    expect(VOICE_SETS.calm.grunt).toBeNull();
    expect(VOICE_SETS.annoyed.grunt?.kind).toBe('mumble');
    expect(VOICE_SETS.angry.grunt?.kind).toBe('growl');
    expect(VOICE_SETS.rage.grunt?.kind).toBe('roar');
  });

  it('breathes faster and louder as the anger rises', () => {
    const rates = VOICE_STATES.map((s) => breathsPerMinute(s));
    const levels = VOICE_STATES.map((s) => VOICE_SETS[s].breathGain);
    for (let i = 1; i < rates.length; i++) {
      expect(rates[i]).toBeGreaterThan(rates[i - 1] as number);
      expect(levels[i]).toBeGreaterThanOrEqual(levels[i - 1] as number);
    }
    // And the rate matches the table.
    VOICE_STATES.forEach((s, i) =>
      expect(Math.abs((rates[i] as number) - VOICE_SETS[s].breathsPerMinute)).toBeLessThanOrEqual(
        1,
      ),
    );
  });

  it('snores while asleep and grunts only when annoyed or worse', () => {
    const run = (state: (typeof VOICE_STATES)[number]): Set<string> => {
      const v = new VoiceScheduler();
      v.setState(state);
      const seen = new Set<string>();
      for (let t = 0; t < 120 * 60; t++) for (const ev of v.update(1 / 60)) seen.add(ev);
      return seen;
    };
    expect(run('sleeping')).toEqual(new Set(['snore']));
    expect(run('calm')).toEqual(new Set(['breath']));
    expect(run('rage').has('roar')).toBe(true);
    expect(run('angry').has('growl')).toBe(true);
  });

  it('cries out on a hand pain or a self-slap', async () => {
    const { e } = engine();
    await e.unlock();
    const n0 = e.soundsStarted;
    e.onEvent({ type: 'HandPain', tick: 1, human: 0, hand: 'left' });
    // The voice cry, no collision cue for a pain event.
    expect(e.soundsStarted).toBeGreaterThan(n0);
  });
});

describe('MVP-AUD-04 ambience', () => {
  it('ticks the clock every second and sends a car past every 18 to 40 s', () => {
    const a = new AmbienceScheduler();
    const ticks: number[] = [];
    const cars: number[] = [];
    let t = 0;
    for (let i = 0; i < 600 * 60; i++) {
      t += 1 / 60;
      for (const ev of a.update(1 / 60)) (ev === 'car' ? cars : ticks).push(t);
    }
    expect(ticks.length).toBeGreaterThanOrEqual(599);
    expect(ticks.length).toBeLessThanOrEqual(601);
    expect(cars.length).toBeGreaterThan(10);
    for (let i = 1; i < cars.length; i++) {
      const gap = (cars[i] as number) - (cars[i - 1] as number);
      expect(gap).toBeGreaterThanOrEqual(18 - 0.05);
      expect(gap).toBeLessThanOrEqual(40 + 0.05);
    }
  });

  it('plays the room tone on the ambience bus once unlocked', async () => {
    const { e, ctx } = engine();
    await e.unlock();
    // The fan loops from the start.
    expect(ctx().sources.some((s) => s.loop && s.started === 1)).toBe(true);
    const before = ctx().sources.length;
    e.update(2);
    expect(ctx().sources.length).toBeGreaterThan(before);
  });
});

describe('MVP-MATCH-06 chimes', () => {
  it('rises with every combo level and stops at the top one', () => {
    const hz = [1, 2, 3, 4, 5].map((level) => chimeNotes('combo', level)[0]?.hz ?? 0);
    expect(hz).toEqual([...hz].sort((a, b) => a - b));
    expect(new Set(hz).size).toBe(5);
    expect(chimeNotes('combo', 9)).toEqual(chimeNotes('combo', 5));
  });

  it('a finished prank is a rising run of notes', () => {
    const notes = chimeNotes('prank');
    expect(notes.length).toBeGreaterThan(2);
    for (let i = 1; i < notes.length; i++) {
      expect(notes[i]?.hz).toBeGreaterThan(notes[i - 1]?.hz ?? 0);
      expect(notes[i]?.at).toBeGreaterThan(notes[i - 1]?.at ?? 0);
    }
  });
});
