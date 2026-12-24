import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  createWorld,
  encodeCommand,
  poseLength,
  readPoseFly,
  snapshotLength,
  v3,
  type SimEvent,
} from '@hvf/core';
import { type Clip } from '@hvf/cinematic';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import { createMatch, type Simulation } from '@hvf/sim';
import { AudioHost, flyAudioInput, humanVoiceState, type AudioLike } from './audio-host.ts';
import { CinematicPlayback, SKIP_GRACE_SECONDS } from './cinematic-playback.ts';
import { clipBuffers } from './cinematic-messages.ts';
import { WorkerCinematics, type CinematicsSource } from './worker/cinematics-host.ts';

const HUMAN_SEAT: [number, number, number] = [-0.75, 0.5, -1.3];

async function killMatch(seed: number): Promise<Simulation> {
  return createMatch({
    seed,
    map: BEDROOM_GRAYBOX,
    agents: [
      { role: 'human', controller: 'replay', spawn: HUMAN_SEAT, posture: 'sitting' },
      { role: 'fly', controller: 'replay', spawn: [-1.08, 0.554, -1.68] },
    ],
    config: { durationSeconds: 600, countdownSeconds: 0 },
  });
}

/** Aim for 300 ticks, then strike once at power 0.6: the same kill the cinematic tests use. */
function drive(sim: Simulation, t: number): void {
  if (t !== 0 && t !== 300) return;
  const fly = sim.world.agents[1]?.position;
  sim.setCommand(
    0,
    encodeCommand({
      kind: CommandKind.Human,
      flags: 0,
      leftTarget: [
        (fly?.[0] ?? 0) - HUMAN_SEAT[0],
        (fly?.[1] ?? 0) - HUMAN_SEAT[1],
        (fly?.[2] ?? 0) - HUMAN_SEAT[2],
      ],
      rightTarget: [0.2, 0.3, -0.4],
      leftPower: 0.6,
      rightPower: 0,
      leftStrikeSeq: t === 300 ? 1 : 0,
      rightStrikeSeq: 0,
    }),
  );
}

describe('WorkerCinematics (MVP-TECH-02 in the worker)', () => {
  it('posts a Kill Cam clip at a real kill and leaves the match hash on every tick unchanged', async () => {
    const plain: number[] = [];
    const a = await killMatch(5);
    for (let t = 0; t < 700; t++) {
      drive(a, t);
      a.step();
      plain.push(a.hash());
    }
    const clips: Clip[] = [];
    const withCin: number[] = [];
    const b = await killMatch(5);
    const cin = new WorkerCinematics({
      matchSeconds: 300,
      setting: 'all',
      onClip: (c) => clips.push(c),
    });
    for (let t = 0; t < 700; t++) {
      drive(b, t);
      cin.afterTick(b, b.step());
      withCin.push(b.hash());
    }
    expect(withCin).toEqual(plain);
    expect(clips).toHaveLength(1);
    const clip = clips[0] as Clip;
    expect(clip.kind).toBe('kill-cam');
    expect(clip.frames.length).toBeGreaterThan(250);
    // The last frame shows the kill: the fly is dead (mode 4) in the pose.
    expect(readPoseFly(clip.frames.at(-1)?.pose ?? new Float32Array(0), 0).mode).toBe(4);
    expect(clipBuffers(clip)).toHaveLength(clip.frames.length * 2);
  });

  it('with the setting off it still records but posts nothing', async () => {
    const clips: Clip[] = [];
    const sim = await killMatch(5);
    const cin = new WorkerCinematics({
      matchSeconds: 300,
      setting: 'off',
      onClip: (c) => clips.push(c),
    });
    for (let t = 0; t < 700; t++) {
      drive(sim, t);
      cin.afterTick(sim, sim.step());
    }
    expect(clips).toHaveLength(0);
    expect(cin.recorded).toBe(700);
  });

  /** A stand-in source: a world whose tick we advance by hand and a fixed pose. */
  function fakeSource(): CinematicsSource & { tickTo(n: number): void } {
    const world = createWorld(1, [
      { role: 'human', controller: 'replay', spawn: [0, 0.5, 0] },
      { role: 'fly', controller: 'replay', spawn: [0.1, 1, 0.1] },
    ]);
    const pose = new Float32Array(poseLength(0, 0, 0, 0));
    return {
      world,
      writePose: () => pose,
      tickTo(n: number) {
        world.tick = n;
      },
    };
  }

  it('stops the batch at Rage and starts its clock on acknowledgement', async () => {
    const sim = await killMatch(13);
    const clips: Clip[] = [];
    const cin = new WorkerCinematics({
      matchSeconds: 300,
      setting: 'all',
      onClip: (clip) => clips.push(clip),
    });
    const events: SimEvent[] = [];
    const run = (ticks: number): void => cin.advance(sim, ticks, (batch) => events.push(...batch));
    run(300);
    sim.world.events.push({ type: 'RageEntered', tick: sim.world.tick, human: 0 });
    run(8);
    expect(clips.map((c) => c.kind)).toEqual(['rage']);
    expect(clips[0]?.frames.at(-1)?.tick).toBe(301);
    expect(sim.world.tick).toBe(301);
    expect(sim.hud()?.ragePhase).toBe('pending');
    const hash = sim.hash();
    run(1200);
    expect(sim.hash()).toBe(hash);
    cin.finish(sim);
    run(1);
    expect(sim.hud()?.ragePhase).toBe('active');
    expect(sim.hud()?.rageTicksLeft).toBe(5400);
    expect(events.filter((e) => e.type === 'RageStarted')).toHaveLength(1);
  });

  it('starts Rage immediately without a clip when disabled or lacking frames', async () => {
    for (const setting of ['all', 'kill-cam', 'off'] as const) {
      const sim = await killMatch(6);
      const clips: Clip[] = [];
      const cin = new WorkerCinematics({
        matchSeconds: 300,
        setting: 'all',
        onClip: (clip) => clips.push(clip),
      });
      cin.setSetting(setting);
      if (setting !== 'all') cin.afterTick(sim, []);
      sim.world.events.push({ type: 'RageEntered', tick: sim.world.tick, human: 0 });
      cin.advance(sim, 2, () => {});
      expect(clips).toEqual([]);
      expect(cin.playing).toBe(false);
      expect(sim.hud()?.ragePhase).toBe('active');
    }
  });

  it('pairs a missed strike with hand pain, records one extra second and freezes on Epic Fail', async () => {
    const sim = await killMatch(10);
    const clips: Clip[] = [];
    const cin = new WorkerCinematics({
      matchSeconds: 300,
      setting: 'all',
      onClip: (clip) => clips.push(clip),
    });
    const run = (ticks: number): void => cin.advance(sim, ticks, () => {});
    run(360);
    sim.world.events.push({ type: 'StrikeMissed', hand: 'right', human: 0, tick: 360 });
    sim.world.events.push({ type: 'HandPain', hand: 'right', human: 0, tick: 360 });
    run(120);
    expect(clips).toHaveLength(0);
    run(8);
    expect(sim.world.tick).toBe(481);
    expect(clips[0]).toMatchObject({ kind: 'epic-fail', subjectId: 0, eventTick: 360 });
    expect(clips[0]?.frames.at(0)?.tick).toBe(60);
    expect(clips[0]?.frames.at(-1)?.tick).toBe(481);
    const left = sim.hud()?.ticksLeft;
    run(8);
    expect(sim.hud()?.ticksLeft).toBe(left);
    cin.finish(sim);
    run(1);
    expect(sim.world.tick).toBe(482);
  });

  it('prioritizes Kill Cam over simultaneous Rage and queued replays', async () => {
    const sim = await killMatch(9);
    const clips: Clip[] = [];
    const cin = new WorkerCinematics({
      matchSeconds: 300,
      setting: 'all',
      onClip: (clip) => clips.push(clip),
    });
    const run = (ticks: number): void => cin.advance(sim, ticks, () => {});
    run(320);
    sim.world.events.push({ type: 'NearMiss', tick: 320, fly: 1, distanceM: 0.004 });
    run(60);
    sim.world.events.push({ type: 'RageEntered', tick: 380, human: 0 });
    sim.world.events.push({
      type: 'HitConfirmed',
      tick: 380,
      attacker: 0,
      victim: 1,
      rule: 'clap',
    });
    run(8);
    expect(clips.map((c) => c.kind)).toEqual(['kill-cam']);
    expect(sim.world.tick).toBe(381);
    cin.finish(sim);
    run(3);
    expect(sim.hud()?.ragePhase).toBe('active');
    expect(clips).toHaveLength(1);
  });

  it('shares a single 10% budget across all four shots, including after settings changes', async () => {
    const sim = await killMatch(14);
    const clips: Clip[] = [];
    const cin = new WorkerCinematics({
      matchSeconds: 300,
      setting: 'all',
      onClip: (clip) => clips.push(clip),
    });
    const run = (ticks: number): void => cin.advance(sim, ticks, () => {});
    const near = (): void => {
      sim.world.events.push({ type: 'NearMiss', tick: sim.world.tick, fly: 1, distanceM: 0.003 });
      run(61);
      cin.finish(sim);
    };
    const fail = (): void => {
      sim.world.events.push({
        type: 'EpicFail',
        tick: sim.world.tick,
        human: 0,
        reason: 'breakage',
      });
      run(121);
      cin.finish(sim);
    };
    run(360);
    near();
    fail();
    cin.setSetting('off');
    cin.setSetting('all');
    run(7200); // both cooldowns have expired
    near();
    sim.world.events.push({ type: 'RageEntered', tick: sim.world.tick, human: 0 });
    run(1);
    cin.finish(sim);
    // A second Epic Fail would put the total over 30 s with the reserved Kill Cam.
    fail();
    sim.world.events.push({
      type: 'HitConfirmed',
      tick: sim.world.tick,
      attacker: 0,
      victim: 1,
      rule: 'clap',
    });
    run(1);
    expect(clips.map((c) => c.kind)).toEqual([
      'near-miss',
      'epic-fail',
      'near-miss',
      'rage',
      'kill-cam',
    ]);
  });

  it('cancels a pending replay when the setting changes mid-match', () => {
    const src = fakeSource();
    const clips: Clip[] = [];
    const cin = new WorkerCinematics({
      matchSeconds: 300,
      setting: 'all',
      onClip: (clip) => clips.push(clip),
    });
    for (let t = 0; t <= 150; t++) {
      src.tickTo(t);
      if (t === 102) cin.setSetting('off');
      if (t === 103) cin.setSetting('all');
      cin.afterTick(
        src,
        t === 50 ? [{ type: 'NearMiss', tick: 49, fly: 1, distanceM: 0.003 }] : [],
      );
    }
    expect(clips).toEqual([]);
  });

  it('waits for the half second after a Near Miss before cutting its clip', () => {
    const src = fakeSource();
    const clips: Clip[] = [];
    const cin = new WorkerCinematics({
      matchSeconds: 300,
      setting: 'all',
      onClip: (c) => clips.push(c),
    });
    for (let t = 1; t <= 300; t++) {
      src.tickTo(t);
      const events: SimEvent[] =
        t === 200 ? [{ type: 'NearMiss', tick: 200, fly: 1, distanceM: 0.0042 }] : [];
      cin.afterTick(src, events);
      if (t < 200 + 1 + 60) expect(clips).toHaveLength(0);
    }
    expect(clips).toHaveLength(1);
    expect(clips[0]?.kind).toBe('near-miss');
    expect(clips[0]?.distanceMm).toBe(4.2);
    // 0.5 s before and 0.5 s after the event, inclusive.
    const ticks = clips[0]?.frames.map((f) => f.tick) ?? [];
    expect(ticks[0]).toBe(140);
    expect(ticks.at(-1)).toBe(261);
  });
});

function syntheticClip(kind: 'kill-cam' | 'near-miss', n = 241): Clip {
  const frames = Array.from({ length: n }, (_, i) => {
    const agents = new Float32Array(snapshotLength(2));
    agents.set([i, 2, 0, 0, 0, 0.5, 0, 0, 0, 0, 1, 1, 1, 0.2 + i * 0.0005, 1.2, -1, 0, 0, 0, 1]);
    return { tick: 1000 + i, agents, pose: new Float32Array(poseLength(0, 0, 0, 0)) };
  });
  return {
    kind,
    eventTick: 1000 + n - 1,
    subjectId: 1,
    frames,
    ...(kind === 'near-miss' ? { distanceMm: 3.2 } : {}),
  };
}

describe('CinematicPlayback (main thread)', () => {
  const boxes = toStaticBoxes(BEDROOM_GRAYBOX);

  for (const kind of ['rage', 'epic-fail'] as const)
    it(
      'moves the camera around the human head for ' + kind + ' and finishes within ten seconds',
      () => {
        const base = syntheticClip('kill-cam', kind === 'rage' ? 241 : 421);
        const frames = base.frames.map((frame) => {
          const pose = new Float32Array(poseLength(0, 0, 1, 0));
          pose[2] = 1;
          pose.set([0, 1, 1, 1, 0, 0, 0], 11);
          return { ...frame, pose };
        });
        const player = new CinematicPlayback(boxes);
        player.start({ ...base, kind, subjectId: 0, frames });
        const first = player.frame(1 / 60);
        expect(first).not.toBeNull();
        expect(first?.camera.target.y).toBeCloseTo(1.2, 0);
        expect(first?.camera.target.z).toBeCloseTo(0.08, 0);
        const second = player.frame(1);
        expect(second?.camera.eye).not.toEqual(first?.camera.eye);
        for (let n = 0; n < 540; n++) player.frame(1 / 60);
        expect(player.active).toBe(false);
      },
    );

  it('plays slowly, aims the camera at the fly and ends by itself', () => {
    const p = new CinematicPlayback(boxes);
    expect(p.active).toBe(false);
    p.start(syntheticClip('kill-cam'));
    expect(p.active).toBe(true);
    let frames = 0;
    let seconds = 0;
    for (;;) {
      const f = p.frame(1 / 60);
      if (!f) break;
      seconds += 1 / 60;
      frames++;
      expect(f.overlay).toBeNull();
      expect(
        Math.hypot(
          f.camera.eye.x - f.camera.target.x,
          f.camera.eye.y - f.camera.target.y,
          f.camera.eye.z - f.camera.target.z,
        ),
      ).toBeGreaterThan(0.01);
    }
    // 240 intervals at 120 Hz = 2 s of match time, shown at 0.4 speed = 5 s.
    expect(seconds).toBeGreaterThan(4.8);
    expect(seconds).toBeLessThan(5.3);
    expect(frames).toBeGreaterThan(280);
    expect(p.active).toBe(false);
  });

  it('shows the Near Miss distance in millimetres over the shot', () => {
    const p = new CinematicPlayback(boxes);
    p.start(syntheticClip('near-miss', 121));
    expect(p.frame(1 / 60)?.overlay).toBe('3,2 mm');
  });

  it('ignores a key held at the start but any input skips it after the grace time', () => {
    const p = new CinematicPlayback(boxes);
    p.start(syntheticClip('kill-cam'));
    p.frame(0.1);
    expect(p.skip()).toBe(false);
    expect(p.active).toBe(true);
    p.frame(SKIP_GRACE_SECONDS);
    expect(p.skip()).toBe(true);
    expect(p.frame(1 / 60)).toBeNull();
    expect(p.active).toBe(false);
  });
});

describe('AudioHost (MVP-AUD-01, AUD-04 glue)', () => {
  function recorder(started: boolean): AudioLike & { log: string[]; buzz: unknown[] } {
    const log: string[] = [];
    const buzz: unknown[] = [];
    return {
      log,
      buzz,
      started,
      unlock: () => {
        log.push('unlock');
        return Promise.resolve();
      },
      setListener: () => void log.push('listener'),
      updateBuzz: (i) => void buzz.push(i),
      setVoicePosition: () => void log.push('voicePos'),
      setVoiceState: (s) => void log.push(`voice:${s}`),
      setPaused: (p) => void log.push(`paused:${p}`),
      onEvent: (e) => {
        log.push(`event:${e.type}`);
        return null;
      },
      update: () => void log.push('update'),
      setBusVolumeDb: (b, db) => void log.push(`db:${b}:${db.toFixed(1)}`),
      chime: () => undefined,
      setBusMuted: (b, m) => void log.push(`mute:${b}:${m}`),
    } as AudioLike & { log: string[]; buzz: unknown[] };
  }

  const frameArgs = {
    dtSeconds: 1 / 60,
    agents: (() => {
      const a = new Float32Array(snapshotLength(2));
      a.set([0, 2, 0, 0, 0, 0.5, 0, 0, 0, 0, 1, 1, 1, 0.3, 1.1, -0.4, 0, 0, 0, 1]);
      return a;
    })(),
    pose: new Float32Array(poseLength(0, 0, 0, 0)),
    ear: v3(0, 1, 0),
    forward: v3(0, 0, -1),
    humanHead: v3(0, 0.7, 0),
    inMatch: true,
    paused: false,
  };

  it('applies the Settings volume sliders to the engine buses (MVP-UI-04)', () => {
    const e = recorder(false);
    new AudioHost(e).applyVolumes({ master: 1, music: 0.5, sfx: 0.1, ambient: 0, ui: 1 });
    expect(e.log).toEqual([
      'mute:master:false',
      'db:master:0.0',
      'mute:music:false',
      'db:music:-6.0',
      'mute:sfx:false',
      'db:sfx:-20.0',
      'mute:ambience:true',
      'mute:ui:false',
      'db:ui:0.0',
    ]);
  });

  it('does nothing before the first gesture has unlocked the engine', () => {
    const e = recorder(false);
    const host = new AudioHost(e);
    host.frame(frameArgs);
    expect(e.log).toEqual([]);
  });

  it('unlocks on the first click, key or touch, then stops listening', async () => {
    const e = recorder(false);
    const handlers = new Map<string, () => void>();
    const target = {
      addEventListener: (t: string, h: () => void) => void handlers.set(t, h),
      removeEventListener: (t: string) => void handlers.delete(t),
    };
    new AudioHost(e).listenForGesture(target);
    expect([...handlers.keys()].sort()).toEqual(['keydown', 'pointerdown', 'touchstart']);
    handlers.get('keydown')?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(e.log).toEqual(['unlock']);
    expect(handlers.size).toBe(0);
  });

  it('forwards events and tells the engine when the game pauses', () => {
    const e = recorder(true);
    const host = new AudioHost(e);
    host.onEvents([{ type: 'MatchStarted', tick: 1 }]);
    host.frame({ ...frameArgs, paused: true });
    expect(e.log).toContain('event:MatchStarted');
    expect(e.log).toContain('paused:true');
  });

  it('reads the fly from the buffers and gives it a velocity from the last frame', () => {
    // Pose with one fly and one body: loudness 0.6, mode 0 (flying), human lying.
    const pose = new Float32Array(poseLength(0, 1, 1, 0));
    pose[1] = 1;
    pose[2] = 1;
    const fo = 11;
    pose.set([1, 0, 80, 0, 0.6, 0, 0], fo);
    pose.set([0, 0, 0, 1, 0], fo + 7);
    const first = flyAudioInput(frameArgs.agents, pose, undefined, 1 / 60);
    expect(first?.position).toEqual({
      x: expect.closeTo(0.3, 5),
      y: expect.closeTo(1.1, 5),
      z: expect.closeTo(-0.4, 5),
    });
    expect(first?.input.loudness).toBeCloseTo(0.6, 6);
    expect(first?.input.alive).toBe(true);
    expect(first?.input.velocity).toEqual(v3(0, 0, 0));
    const moved = flyAudioInput(frameArgs.agents, pose, v3(0.28, 1.1, -0.4), 0.01);
    expect(moved?.input.velocity.x).toBeCloseTo(2, 4);
    expect(humanVoiceState(pose)).toBe('sleeping');
    expect(flyAudioInput(frameArgs.agents, new Float32Array(0), undefined, 1)).toBeUndefined();
  });

  it('tracks all six voice states from the sim total, including cooling down and a new match', () => {
    const e = recorder(true);
    const host = new AudioHost(e);
    const pose = new Float32Array(poseLength(0, 0, 1, 0));
    pose[2] = 1;
    const frame = () => host.frame({ ...frameArgs, pose });
    frame();
    pose.set([0, 1, 1, 1, 0, 0, 0], 11);
    let previous = 0;
    for (const total of [19, 20, 40, 60, 80, 39]) {
      host.onEvents([
        { type: 'AnnoyanceChanged', human: 0, tick: 1, total, delta: total - previous },
      ]);
      previous = total;
      frame();
    }
    host.onEvents([{ type: 'MatchStarted', tick: 2 }]);
    frame();
    expect(e.log.filter((s) => s.startsWith('voice:'))).toEqual([
      'voice:sleeping',
      'voice:calm',
      'voice:irritated',
      'voice:annoyed',
      'voice:angry',
      'voice:rage',
      'voice:irritated',
      'voice:calm',
    ]);
    pose.set([0, 0, 0, 1, 0, 0, 0], 11);
    expect(humanVoiceState(pose, 'calm', true)).toBe('calm');
    pose[17] = 1;
    expect(humanVoiceState(pose, 'rage', true)).toBe('sleeping');
  });

  it('keeps the menu background silent: the buzz is muted outside a match', () => {
    const pose = new Float32Array(poseLength(0, 1, 0, 0));
    pose[1] = 1;
    pose.set([1, 0, 80, 0, 0.6, 0, 0], 11);
    const e = recorder(true);
    new AudioHost(e).frame({ ...frameArgs, pose, inMatch: false });
    expect((e.buzz[0] as { loudness: number }).loudness).toBe(0);
  });
});
