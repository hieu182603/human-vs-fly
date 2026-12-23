import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  SIM_HZ,
  SeededRng,
  encodeCommand,
  pointBoxDistance,
  snapshotLength,
  sweepSphere,
  v3,
  vDist,
  vSub,
  writeSnapshot,
  type SimEvent,
} from '@hvf/core';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '../../maps/src/index.ts';
import { createMatch, type Simulation } from '../../sim/src/index.ts';
import {
  CINEMATIC_COOLDOWN_TICKS,
  CinematicDirector,
  CinematicRateLimiter,
  ClipPlayer,
  KILL_CAM_RIG,
  ReplayRecorder,
  SHOT_TEMPLATES,
  agentPosition,
  cutClip,
  formatMillimetres,
  humanShotCamera,
  planShot,
  shotCamera,
  type ReplayFrame,
} from './index.ts';

describe('CinematicRateLimiter', () => {
  it('allows each non-Kill-Cam cinematic once per 60 s', () => {
    const r = new CinematicRateLimiter();
    expect(r.tryPlay('near-miss', 0)).toBe(true);
    expect(r.tryPlay('near-miss', CINEMATIC_COOLDOWN_TICKS - 1)).toBe(false);
    expect(r.tryPlay('epic-fail', 10)).toBe(true);
    expect(r.tryPlay('near-miss', CINEMATIC_COOLDOWN_TICKS)).toBe(true);
  });

  it('never limits Kill Cam', () => {
    const r = new CinematicRateLimiter();
    expect(r.tryPlay('kill-cam', 0)).toBe(true);
    expect(r.tryPlay('kill-cam', 1)).toBe(true);
  });
});

/** Human seated on the bed edge by the left nightstand (same as the hit harnesses). */
const HUMAN_SEAT: [number, number, number] = [-0.75, 0.5, -1.3];

const hit = (tick: number): SimEvent => ({
  type: 'HitConfirmed',
  tick,
  attacker: 0,
  victim: 1,
  rule: 'pinned',
});
const miss = (tick: number, distanceM = 0.0032): SimEvent => ({
  type: 'NearMiss',
  tick,
  fly: 1,
  distanceM,
});

const MATCH = { matchSeconds: 300, setting: 'all' } as const;

describe('CinematicDirector (MVP-CINE-01, 02, 05)', () => {
  it('plays a Kill Cam for 100% of confirmed hits, with no frequency limit', () => {
    const d = new CinematicDirector(MATCH);
    for (let i = 0; i < 20; i++) expect(d.onEvent(hit(1000 + i))?.kind).toBe('kill-cam');
  });

  it('cuts the Kill Cam from the last 2.5 s before the hit', () => {
    const r = new CinematicDirector(MATCH).onEvent(hit(5000));
    expect(r?.fromTick).toBe(5000 - 2.5 * SIM_HZ);
    expect(r?.readyTick).toBe(5001);
    expect(r?.subjectId).toBe(1);
  });

  it('plays a Near Miss with its distance in millimetres, at most once per 60 s', () => {
    const d = new CinematicDirector(MATCH);
    const first = d.onEvent(miss(100, 0.0032));
    expect(first?.kind).toBe('near-miss');
    expect(first?.distanceMm).toBe(3.2);
    expect(first?.readyTick).toBe(100 + 1 + 0.5 * SIM_HZ);
    expect(d.onEvent(miss(200))).toBeNull();
    expect(d.onEvent(miss(100 + CINEMATIC_COOLDOWN_TICKS))?.kind).toBe('near-miss');
  });

  it('ignores events that are not triggers', () => {
    const d = new CinematicDirector(MATCH);
    expect(d.onEvent({ type: 'FlyBuzzed', tick: 1, fly: 1 })).toBeNull();
  });

  it('honours the setting: all, Kill Cam only, off', () => {
    const only = new CinematicDirector({ matchSeconds: 300, setting: 'kill-cam' });
    expect(only.onEvent(miss(10))).toBeNull();
    expect(only.onEvent(hit(11))?.kind).toBe('kill-cam');
    const off = new CinematicDirector({ matchSeconds: 300, setting: 'off' });
    expect(off.onEvent(hit(12))).toBeNull();
  });

  it('cuts Rage immediately from past frames, once, and Epic Fail only after the sim pairs events', () => {
    const d = new CinematicDirector(MATCH);
    const rage = d.onEvent({ type: 'RageEntered', tick: 600, human: 3 });
    expect(rage).toMatchObject({ kind: 'rage', subjectId: 3, fromTick: 360, readyTick: 601 });
    expect(d.onEvent({ type: 'RageEntered', tick: 7800, human: 3 })).toBeNull();
    expect(d.onEvent({ type: 'StrikeMissed', tick: 8200, human: 3, hand: 'left' })).toBeNull();
    expect(
      d.onEvent({ type: 'SelfSlap', tick: 8210, human: 3, hand: 'left', speed: 3 }),
    ).toBeNull();
    expect(
      d.onEvent({ type: 'EpicFail', tick: 8210, human: 3, reason: 'self-slap' }),
    ).toMatchObject({ kind: 'epic-fail', subjectId: 3, fromTick: 7910, readyTick: 8331 });
  });

  it('bills all four real replays against one budget, including the event frame and slow motion', () => {
    const d = new CinematicDirector(MATCH);
    const rec = new ReplayRecorder();
    for (let t = 1; t <= 1200; t++) {
      const f = frame(t, 1);
      rec.record(t, f.agents, f.pose);
    }
    const events: SimEvent[] = [
      miss(350),
      { type: 'EpicFail', tick: 500, human: 0, reason: 'breakage' },
      { type: 'RageEntered', tick: 800, human: 0 },
      hit(1100),
    ];
    let billed = 0;
    for (const event of events) {
      const req = d.onEvent(event);
      const clip = req && cutClip(rec, req);
      if (!clip) throw new Error('Expected a replay for ' + event.type);
      const player = new ClipPlayer(clip);
      if (event.type === 'RageEntered') expect(player.realSeconds).toBeCloseTo(4, 1);
      billed += Math.ceil(player.realSeconds * SIM_HZ - 1e-8);
      expect(d.usedBudgetTicks).toBe(billed);
    }
    expect(billed).toBeLessThanOrEqual(d.budgetTicks);
  });

  it('formats millimetres with one decimal and a comma', () => {
    expect(formatMillimetres(3.2)).toBe('3,2 mm');
    expect(formatMillimetres(12)).toBe('12,0 mm');
  });
});

function frame(tick: number, flyX: number): { agents: Float32Array; pose: Float32Array } {
  const agents = new Float32Array(snapshotLength(2));
  agents.set([tick, 2, 0, 0, 0, 0.5, 0, 0, 0, 0, 1, 1, 1, flyX, 1, 0, 0, 0, 0, 1], 0);
  return { agents, pose: new Float32Array(11) };
}

describe('ReplayRecorder (MVP-TECH-02 ring)', () => {
  it('keeps exactly the newest 15 s and returns independent copies', () => {
    const rec = new ReplayRecorder();
    expect(rec.capacity).toBe(15 * SIM_HZ);
    for (let t = 1; t <= 2000; t++) {
      const f = frame(t, t / 1000);
      rec.record(t, f.agents, f.pose);
    }
    expect(rec.size).toBe(1800);
    expect(rec.oldestTick).toBe(201);
    expect(rec.newestTick).toBe(2000);
    const copy = rec.copyRange(1990, 2000);
    expect(copy).toHaveLength(11);
    const x = agentPosition(copy[0]?.agents as Float32Array, 1)?.x as number;
    expect(x).toBeCloseTo(1.99, 5);
    // Recording more never changes a copy already cut.
    const more = frame(2001, 9);
    rec.record(2001, more.agents, more.pose);
    expect(agentPosition(copy[0]?.agents as Float32Array, 1)?.x).toBeCloseTo(1.99, 5);
  });

  it('restarts when the buffers change size (a new match)', () => {
    const rec = new ReplayRecorder(10);
    const f = frame(1, 0);
    rec.record(1, f.agents, f.pose);
    rec.record(2, new Float32Array(snapshotLength(3)), f.pose);
    expect(rec.size).toBe(1);
  });
});

describe('shot planning (MVP-CINE-01)', () => {
  const boxes = toStaticBoxes(BEDROOM_GRAYBOX);
  const { min, max } = BEDROOM_GRAYBOX.bounds;
  const fakeFrame = (fly: [number, number, number]): ReplayFrame => {
    const agents = new Float32Array(snapshotLength(2));
    agents.set([0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, fly[0], fly[1], fly[2], 0, 0, 0, 1], 0);
    return { tick: 0, agents, pose: new Float32Array(11) };
  };

  it('never puts the camera inside or behind a surface, 1000 random fly spots', () => {
    const rng = new SeededRng(7);
    let checked = 0;
    for (let i = 0; i < 1000; i++) {
      const fly = v3(
        min[0] + 0.05 + rng.nextFloat() * (max[0] - min[0] - 0.1),
        0.02 + rng.nextFloat() * 2.5,
        min[2] + 0.1 + rng.nextFloat() * (max[2] - min[2] - 0.2),
      );
      // Skip spots inside furniture: a living fly is never there.
      if (boxes.some((b) => pointBoxDistance(b, fly) < 0.02)) continue;
      const plan = planShot(boxes, fly, KILL_CAM_RIG);
      for (const p of [0, 0.5, 1]) {
        const cam = shotCamera(plan, boxes, fakeFrame([fly.x, fly.y, fly.z]), 1, p);
        expect(cam).toBeDefined();
        if (!cam) continue;
        // Not inside any box, and nothing solid between the eye and the fly.
        expect(boxes.some((b) => pointBoxDistance(b, cam.eye) === 0)).toBe(false);
        const toFly = vSub(fly, cam.eye);
        expect(sweepSphere(boxes, cam.eye, toFly, 0)).toBeNull();
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(2000);
  });

  it('is deterministic: same room and fly spot give the same angle', () => {
    const a = planShot(boxes, v3(0.9, 1.2, -1.5), KILL_CAM_RIG);
    const b = planShot(boxes, v3(0.9, 1.2, -1.5), KILL_CAM_RIG);
    expect(a).toEqual(b);
  });

  it('chooses an open angle in the open room and a different one in a corner', () => {
    const open = planShot(boxes, v3(0, 1.5, 0), KILL_CAM_RIG);
    const corner = planShot(boxes, v3(min[0] + 0.05, 2.6, max[2] - 0.1), KILL_CAM_RIG);
    expect(
      vDist(
        shotCamera(open, boxes, fakeFrame([0, 1.5, 0]), 1, 0)?.eye ?? v3(0, 0, 0),
        v3(0, 1.5, 0),
      ),
    ).toBeGreaterThan(0.15);
    expect([open.azimuth, open.elevation]).not.toEqual([corner.azimuth, corner.elevation]);
  });
});

describe('MVP-CINE-03/04 human cameras', () => {
  const body = { from: 'standing', to: 'standing', progress: 1, yaw: 0 } as const;
  const head = v3(0, 1.6, 0);

  it('opens on the face, then pulls back; Epic Fail always has the wider view', () => {
    const open = humanShotCamera('rage', [], head, body, 0);
    const end = humanShotCamera('rage', [], head, body, 1);
    const fail = humanShotCamera('epic-fail', [], head, body, 0);
    expect(open.target).toEqual(head);
    expect(open.eye.z).toBeLessThan(head.z);
    // Close, but outside the big head.
    expect(vDist(open.eye, head)).toBeGreaterThan(0.45);
    expect(vDist(open.eye, head)).toBeLessThan(0.7);
    expect(vDist(end.eye, end.target)).toBeGreaterThan(1.2);
    expect(vDist(fail.eye, fail.target)).toBeGreaterThan(1.7);
    expect(fail.target.y).toBeLessThan(head.y);
    const lying = humanShotCamera('rage', [], head, { ...body, to: 'lying' }, 0);
    expect(lying.eye.y).toBeGreaterThan(head.y + 0.2);
  });

  it('keeps an unobstructed line to the human next to a wall', () => {
    const room = toStaticBoxes(BEDROOM_GRAYBOX);
    for (const kind of ['rage', 'epic-fail'] as const) {
      const camera = humanShotCamera(kind, room, v3(-0.55, 1.6, -1.82), body, 1);
      expect(vDist(camera.eye, camera.target)).toBeGreaterThan(1);
      expect(room.some((b) => pointBoxDistance(b, camera.eye) === 0)).toBe(false);
      expect(sweepSphere(room, camera.eye, vSub(camera.target, camera.eye), 0)).toBeNull();
    }
  });
});

describe('ClipPlayer (slow motion, skip)', () => {
  function clipOf(n: number, kind: 'kill-cam' | 'near-miss') {
    const rec = new ReplayRecorder(400);
    for (let t = 1; t <= n; t++) {
      const f = frame(t, t);
      rec.record(t, f.agents, f.pose);
    }
    const clip = cutClip(rec, {
      kind,
      eventTick: n,
      fromTick: 1,
      readyTick: n,
      subjectId: 1,
    });
    if (!clip) throw new Error('no clip');
    return clip;
  }

  it('plays slower than real time and ends on the last frame', () => {
    const p = new ClipPlayer(clipOf(301, 'kill-cam'));
    // 300 intervals at 120 Hz = 2.5 s of match time, at 0.4 speed = 6.25 s.
    expect(p.realSeconds).toBeCloseTo(2.5 / SHOT_TEMPLATES['kill-cam'].speed, 6);
    p.advance(1);
    expect(p.done).toBe(false);
    expect(p.sample().next.tick - p.sample().prev.tick).toBe(1);
    const half = p.sample().prev.tick;
    expect(half).toBeCloseTo(1 + 1 * SIM_HZ * 0.4, 0);
    p.advance(10);
    expect(p.done).toBe(true);
    expect(p.sample().progress).toBe(1);
  });

  it('caps even a longer Rage replay at ten real seconds', () => {
    const f = frame(0, 1);
    const frames = Array.from({ length: 1201 }, (_, tick) => ({ tick, ...f }));
    const p = new ClipPlayer({ kind: 'rage', subjectId: 0, frames, eventTick: 1200 });
    expect(p.realSeconds).toBe(10);
    p.advance(10);
    expect(p.done).toBe(true);
  });

  it('skip() ends it at once, on any key', () => {
    const p = new ClipPlayer(clipOf(50, 'near-miss'));
    expect(p.done).toBe(false);
    p.skip();
    expect(p.done).toBe(true);
  });

  it('returns null when the ring holds none of the window', () => {
    const rec = new ReplayRecorder(10);
    expect(
      cutClip(rec, { kind: 'kill-cam', eventTick: 5, fromTick: 0, readyTick: 5, subjectId: 1 }),
    ).toBeNull();
  });
});

/**
 * A short match with a real kill: the fly sits on the left nightstand (the strike harness
 * spot) and the human aims for 2.5 s, then strikes (power 0.6) every 5 s.
 */
async function playScripted(
  seed: number,
  ticks: number,
  onTick: (sim: Simulation, events: SimEvent[]) => void,
): Promise<Simulation> {
  const sim = await createMatch({
    seed,
    map: BEDROOM_GRAYBOX,
    agents: [
      { role: 'human', controller: 'replay', spawn: HUMAN_SEAT, posture: 'sitting' },
      { role: 'fly', controller: 'replay', spawn: [-1.08, 0.554, -1.68] },
    ],
    config: { durationSeconds: 600, countdownSeconds: 0 },
  });
  const rng = new SeededRng(seed ^ 0x5c41);
  let seq = 0;
  const aimCommand = (strike: number): void => {
    const fly = sim.world.agents[1]?.position;
    const body = HUMAN_SEAT;
    const aim: [number, number, number] = [
      (fly?.[0] ?? 0) - body[0] + (rng.nextFloat() - 0.5) * 0.004,
      (fly?.[1] ?? 0) - body[1],
      (fly?.[2] ?? 0) - body[2] + (rng.nextFloat() - 0.5) * 0.004,
    ];
    sim.setCommand(
      0,
      encodeCommand({
        kind: CommandKind.Human,
        flags: 0,
        leftTarget: aim,
        rightTarget: [0.2, 0.3, -0.4],
        leftPower: 0.6,
        rightPower: 0,
        leftStrikeSeq: strike,
        rightStrikeSeq: 0,
      }),
    );
  };
  for (let t = 0; t < ticks; t++) {
    // Aim for 60 ticks, then strike (the strike sequence number goes up), then aim again.
    if (t % 600 === 0) aimCommand(seq);
    if (t % 600 === 300) aimCommand(++seq);
    const events = sim.step();
    onTick(sim, events);
  }
  return sim;
}

describe('MVP-TECH-02: cinematics never touch the match', () => {
  const SEED = 20261220;
  const TICKS = 1500;

  it('gives the same state hash on every tick with the recorder, director and playback running', async () => {
    const plain: number[] = [];
    await playScripted(SEED, TICKS, (sim) => plain.push(sim.hash()));

    const rec = new ReplayRecorder();
    const director = new CinematicDirector(MATCH);
    const withCinematics: number[] = [];
    let clips = 0;
    await playScripted(SEED, TICKS, (sim, events) => {
      rec.record(sim.world.tick, writeSnapshot(sim.world), sim.writePose());
      for (const e of events) {
        const req = director.onEvent(e);
        if (!req) continue;
        const clip = cutClip(rec, req);
        if (clip) {
          clips++;
          // Play the whole clip while the match is running; it must not matter.
          const p = new ClipPlayer(clip);
          while (!p.done) {
            p.advance(0.05);
            p.sample();
          }
        }
      }
      withCinematics.push(sim.hash());
    });
    expect(withCinematics).toEqual(plain);
    expect(plain.length).toBe(TICKS);
    expect(clips).toBeGreaterThan(0);
  });

  it('replays fly and hand positions within 1 mm of the original match (Kill Cam)', async () => {
    const rec = new ReplayRecorder();
    // What the live match showed on each tick, kept to compare with the replay.
    const live = new Map<number, { fly: Float64Array; pose: Float32Array }>();
    const worst = { fly: 0, hand: 0, frames: 0 };
    let kill: { tick: number } | undefined;
    // Many seeds so at least one scripted match ends in a hit; stop at the first.
    for (let seed = 1; seed <= 10 && !kill; seed++) {
      rec.clear();
      live.clear();
      await playScripted(seed, 900, (sim, events) => {
        if (kill) return;
        const fly = sim.world.agents[1]?.position.slice() as Float64Array;
        live.set(sim.world.tick, { fly, pose: sim.writePose().slice() });
        rec.record(sim.world.tick, writeSnapshot(sim.world), sim.writePose());
        for (const e of events) {
          if (e.type !== 'HitConfirmed') continue;
          kill = { tick: e.tick };
          const clip = cutClip(rec, {
            kind: 'kill-cam',
            eventTick: e.tick,
            fromTick: e.tick - 300,
            readyTick: e.tick,
            subjectId: e.victim,
          });
          expect(clip).not.toBeNull();
          for (const f of clip?.frames ?? []) {
            const orig = live.get(f.tick);
            if (!orig) continue;
            const p = agentPosition(f.agents, e.victim);
            worst.fly = Math.max(
              worst.fly,
              Math.hypot(
                (p?.x ?? 99) - (orig.fly[0] as number),
                (p?.y ?? 99) - (orig.fly[1] as number),
                (p?.z ?? 99) - (orig.fly[2] as number),
              ),
            );
            for (let i = 0; i < f.pose.length; i++)
              worst.hand = Math.max(
                worst.hand,
                Math.abs((f.pose[i] as number) - (orig.pose[i] as number)),
              );
            worst.frames++;
          }
        }
      });
    }
    expect(kill).toBeDefined();
    expect(worst.frames).toBeGreaterThan(100);
    expect(worst.fly).toBeLessThan(0.001);
    expect(worst.hand).toBeLessThan(0.001);
  });
});
