/** MVP-HAND-09 light switches and MVP-MAP-06 nightlight breaking, in the bedroom gray box. */
import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  HumanFlag,
  POSE_HAND_HEADER,
  createWorld,
  encodeCommand,
  readPoseMatch,
  readPoseProp,
  poseCounts,
  poseHandOffset,
  v3,
  vAdd,
  vDist,
  type AgentSpec,
  type HumanPosture,
  type SimEvent,
} from '@hvf/core';
import { DEFAULT_BODY_PARAMS, bodyPointOffset, createHandsSystem } from '@hvf/hands';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import type { PropsSystem } from '@hvf/props';
import { SWITCH_REACH, createMatch, createRoomSystem, type Simulation } from './index.ts';

const NIGHT = BEDROOM_GRAYBOX.switches.find((s) => s.light === 'nightlight');
const CEILING = BEDROOM_GRAYBOX.switches.find((s) => s.light === 'ceiling');

async function sim(
  at: readonly [number, number, number],
  posture: HumanPosture,
): Promise<Simulation> {
  const agents: AgentSpec[] = [
    { role: 'human', controller: 'local-player', spawn: at, posture },
    { role: 'fly', controller: 'ai', spawn: [0.2, 1.2, 1.4] },
  ];
  return createMatch({ seed: 7, map: BEDROOM_GRAYBOX, agents });
}

function interact(s: Simulation, on: boolean): void {
  s.setCommand(
    0,
    encodeCommand({
      kind: CommandKind.Human,
      flags: on ? HumanFlag.Interact : 0,
      leftTarget: [-0.2, 0.3, -0.4],
      rightTarget: [0.2, 0.3, -0.4],
      leftPower: 0,
      rightPower: 0,
      leftStrikeSeq: 0,
      rightStrikeSeq: 0,
    }),
  );
}

/** One press of the interact key: down for 2 ticks, then up for 2. */
function press(s: Simulation): SimEvent[] {
  const ev: SimEvent[] = [];
  interact(s, true);
  ev.push(...s.step(), ...s.step());
  interact(s, false);
  ev.push(...s.step(), ...s.step());
  return ev;
}

const lights = (ev: SimEvent[]) => ev.filter((e) => e.type === 'LightChanged');

/** Nearest shoulder of a human at `at` in `posture`, to a point. */
function reachTo(
  at: readonly [number, number, number],
  posture: HumanPosture,
  p: readonly number[],
) {
  const pose = { from: posture, to: posture, progress: 1, yaw: 0 };
  const target = v3(p[0] as number, p[1] as number, p[2] as number);
  return Math.min(
    ...(['leftShoulder', 'rightShoulder'] as const).map((s) =>
      vDist(vAdd(v3(at[0], at[1], at[2]), bodyPointOffset(DEFAULT_BODY_PARAMS, pose, s)), target),
    ),
  );
}

describe('MVP-HAND-09 light switches', () => {
  it('sitting on the bed, the nightlight switch is in reach: each press turns it on, then off', async () => {
    const at = BEDROOM_GRAYBOX.humanStart;
    expect(reachTo(at, 'sitting', NIGHT?.position ?? [])).toBeLessThanOrEqual(SWITCH_REACH);
    const s = await sim(at, 'sitting');
    s.step();
    expect(readPoseMatch(s.writePose())).toMatchObject({ lights: 'off', switchHint: 1 });
    expect(lights(press(s))).toMatchObject([{ light: 'nightlight', on: true, human: 0 }]);
    expect(readPoseMatch(s.writePose()).lights).toBe('nightlight');
    // Held down: one press, one change.
    expect(lights(press(s))).toMatchObject([{ light: 'nightlight', on: false }]);
    expect(readPoseMatch(s.writePose()).lights).toBe('off');
  });

  it('the ceiling switch by the door is out of reach from the bed and does nothing', async () => {
    const at = BEDROOM_GRAYBOX.humanStart;
    expect(reachTo(at, 'sitting', CEILING?.position ?? [])).toBeGreaterThan(SWITCH_REACH);
    const s = await sim([0, 0.5, -0.4], 'sitting');
    expect(reachTo([0, 0.5, -0.4], 'sitting', NIGHT?.position ?? [])).toBeGreaterThan(SWITCH_REACH);
    expect(lights(press(s))).toEqual([]);
    expect(readPoseMatch(s.writePose())).toMatchObject({ lights: 'off', switchHint: -1 });
  });

  it('standing by the door, the ceiling light comes on and wins over the nightlight', async () => {
    const at = [-0.6, 0.5, BEDROOM_GRAYBOX.bounds.max[2] - 0.4] as const;
    expect(reachTo(at, 'standing', CEILING?.position ?? [])).toBeLessThanOrEqual(SWITCH_REACH);
    const s = await sim(at, 'standing');
    expect(lights(press(s))).toMatchObject([{ light: 'ceiling', on: true }]);
    expect(readPoseMatch(s.writePose()).lights).toBe('ceiling');
  });

  it('only a shoulder within 0.7 m counts, checked at 200 spots around the room', async () => {
    const world = createWorld(1, [
      { role: 'human', controller: 'ai', spawn: [0, 0.5, 0], posture: 'standing' },
    ]);
    const hands = createHandsSystem([]);
    hands.init?.(world);
    const room = createRoomSystem(BEDROOM_GRAYBOX, hands);
    let n = 0;
    const { min, max } = BEDROOM_GRAYBOX.bounds;
    for (let x = min[0] + 0.15; x <= max[0]; x += 0.4) {
      for (let z = min[2] + 0.2; z <= max[2]; z += 0.2) {
        const a = world.agents[0];
        a?.position.set([x, 0.5, z]);
        const sw = room.reachableSwitch(world, 0);
        for (const def of BEDROOM_GRAYBOX.switches) {
          const d = reachTo([x, 0.5, z], 'standing', def.position);
          if (d <= SWITCH_REACH) expect(sw).not.toBeNull();
        }
        if (sw)
          expect(reachTo([x, 0.5, z], 'standing', sw.position)).toBeLessThanOrEqual(SWITCH_REACH);
        n++;
      }
    }
    expect(n).toBeGreaterThanOrEqual(150);
  });
});

describe('MVP-MAP-06 nightlight breaking', () => {
  it('when the lamp breaks the nightlight goes dark at once and its switch no longer lights it', () => {
    const world = createWorld(1, [
      { role: 'human', controller: 'ai', spawn: BEDROOM_GRAYBOX.humanStart },
    ]);
    const hands = createHandsSystem([]);
    hands.init?.(world);
    let lampBroken = false;
    const props = {
      isBroken: (id: string) => id === 'lamp' && lampBroken,
    } as unknown as PropsSystem;
    const room = createRoomSystem(BEDROOM_GRAYBOX, hands, props, {
      ceiling: false,
      nightlight: true,
    });
    const ctx = { dt: 1 / 120, tick: 0, substep: 0 };
    room.step(world, ctx);
    expect(room.lightState()).toBe('nightlight');
    lampBroken = true;
    room.step(world, { ...ctx, tick: 1 });
    expect(room.lightState()).toBe('off');
    expect(world.events.drain()).toMatchObject([
      { type: 'LightChanged', light: 'nightlight', on: false, human: -1 },
    ]);
  });

  it('props are in the pose buffer, at rest where the map puts them', async () => {
    const s = await sim(BEDROOM_GRAYBOX.humanStart, 'sitting');
    s.step();
    const buf = s.writePose();
    expect(poseCounts(buf).props).toBe(3);
    const glass = readPoseProp(buf, 1);
    expect(glass).toMatchObject({ index: 1, broken: false });
    expect(glass.position[0]).toBeCloseTo(-1.18, 2);
    expect(glass.rotation[3]).toBeCloseTo(1, 3);
  });
});

describe('a waiting hand and the props', () => {
  type Aim = readonly [number, number, number];
  const FREE: Aim = [0, 1.1, -0.35];

  /** Stands by the bed, holds the hands at `wait`, then may strike at `strike`; did the lamp break? */
  async function lampBreaks(wait: Aim, strike?: Aim): Promise<boolean> {
    const s = await sim([1.15, 0.5, -1.3], 'standing');
    let broken = false;
    for (let i = 0; i < 240; i++) {
      s.setCommand(
        0,
        encodeCommand({
          kind: CommandKind.Human,
          flags: 0,
          leftTarget: FREE,
          rightTarget: strike && i >= 100 ? strike : wait,
          leftPower: 0,
          rightPower: 1,
          leftStrikeSeq: 0,
          rightStrikeSeq: strike && i >= 104 ? 1 : 0,
        }),
      );
      for (const e of s.step(false))
        if (e.type === 'PropBroken' && e.prop === 'lamp') broken = true;
    }
    return broken;
  }

  it('aiming around the nightstand does not knock the lamp over, strikes at it can', async () => {
    for (const x of [-0.15, 0, 0.1])
      for (const z of [-0.55, -0.4]) expect(await lampBreaks([x, 0.05, z])).toBe(false);
    let strikes = 0;
    for (const x of [0, 0.05, 0.1, 0.15])
      for (const y of [0.2, 0.3, 0.45]) if (await lampBreaks(FREE, [x, y, -0.58])) strikes++;
    expect(strikes).toBeGreaterThan(0);
  });

  it('slides off the lamp on its way down instead of hanging on to it', async () => {
    const s = await sim([0.75, 0.5, -1.3], 'sitting');
    const aim: Aim = [0.45, 0.05, -0.38];
    for (let i = 0; i < 360; i++) {
      s.setCommand(
        0,
        encodeCommand({
          kind: CommandKind.Human,
          flags: 0,
          leftTarget: FREE,
          rightTarget: aim,
          leftPower: 0,
          rightPower: 0,
          leftStrikeSeq: 0,
          rightStrikeSeq: 0,
        }),
      );
      s.step(false);
    }
    // Middle of the four palm capsules of the right hand (two ends each).
    const o = poseHandOffset(1) + POSE_HAND_HEADER;
    const caps = s.writePose().subarray(o, o + 24);
    const mean = (axis: number): number =>
      [0, 1, 2, 3, 4, 5, 6, 7].reduce((sum, k) => sum + (caps[k * 3 + axis] ?? 0), 0) / 8;
    // The shade tops out at 1.03 m; the hand waits below that, over the aim.
    expect(mean(1)).toBeLessThan(0.95);
    expect(Math.hypot(mean(0) - 1.2, mean(2) + 1.68)).toBeLessThan(0.12);
  });
});
