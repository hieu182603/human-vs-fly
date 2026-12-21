import { describe, expect, it } from 'vitest';
type Vec3Like = readonly [number, number, number];
import { CommandKind, FlyFlag, HumanFlag, decodeCommand, encodeCommand } from '@hvf/core';
import {
  ASSIST_MAX_TURN,
  GRAB_HOLD_MS,
  SWIPE_FULL_SPEED,
  SWIPE_MIN_SPEED,
  TouchFly,
  TouchHands,
  assistAim,
  chargePower,
  flyCommandFrom,
  humanCommandFrom,
  humanCommandFromTouch,
  withHumanGaze,
} from './index.ts';

const W = 800;
const H = 400;
const hands = (): TouchHands => {
  const t = new TouchHands();
  t.setViewport(W, H);
  return t;
};
/** Swipe `dx` px right in `ms`, in 10 ms steps, and lift. */
function swipe(t: TouchHands, id: number, x0: number, y: number, dx: number, ms: number, t0 = 0) {
  t.down(id, x0, y, t0);
  for (let s = 10; s <= ms; s += 10) t.move(id, x0 + (dx * s) / ms, y, t0 + s);
  t.up(id, t0 + ms);
}
const aim: Vec3Like = [0, 0.3, -0.5];
const bytes = (c: Parameters<typeof encodeCommand>[0]): number[] => [...encodeCommand(c)];

describe('MVP-CTRL-03 touch hands', () => {
  it('a fast swipe on the left half is a left strike, its speed is the power', () => {
    const t = hands();
    // 400 px over 100 ms = 10 screen heights per second: full power.
    swipe(t, 1, 100, 200, 300, 100);
    expect(t.strike(0).seq).toBe(1);
    expect(t.strike(0).lastPower).toBe(1);
    expect(t.strike(1).seq).toBe(0);
    // A swipe at 2.5 heights per second (100 px in 100 ms) is half power.
    swipe(t, 2, 500, 200, 100, 100, 1000);
    expect(t.strike(1).seq).toBe(1);
    expect(t.strike(1).lastPower).toBeCloseTo(2.5 / SWIPE_FULL_SPEED, 6);
  });

  it('a slow drag turns the camera and is no strike', () => {
    const t = hands();
    swipe(t, 1, 100, 200, 100, 1000);
    expect(t.strike(0).seq).toBe(0);
    expect(t.yaw).toBeGreaterThan(0.5);
  });

  it('a swipe below the minimum speed is no strike', () => {
    const t = hands();
    const dx = SWIPE_MIN_SPEED * 0.8 * H * 0.1;
    swipe(t, 1, 100, 200, dx, 100);
    expect(t.strike(0).seq).toBe(0);
  });

  it('a finger that waits before lifting is no strike (speed is read just before release)', () => {
    const t = hands();
    t.down(1, 100, 200, 0);
    t.move(1, 300, 200, 50);
    t.up(1, 400);
    expect(t.strike(0).seq).toBe(0);
  });

  it('two fingers moving toward each other clap once, with no strikes', () => {
    const t = hands();
    t.down(1, 100, 200, 0);
    t.down(2, 700, 200, 0);
    for (let s = 20; s <= 200; s += 20) {
      t.move(1, 100 + s, 200, s);
      t.move(2, 700 - s, 200, s);
    }
    expect(t.clapSeq).toBe(1);
    t.up(1, 220);
    t.up(2, 220);
    expect(t.strike(0).seq).toBe(0);
    expect(t.strike(1).seq).toBe(0);
    expect(humanCommandFromTouch(t, aim).clapSeq).toBe(1);
  });

  it('a finger held still grabs while it stays down, and its release is no strike', () => {
    const t = hands();
    t.down(1, 600, 200, 0);
    t.update(GRAB_HOLD_MS - 10);
    expect(t.grabbing(1)).toBe(false);
    t.update(GRAB_HOLD_MS + 10);
    expect(t.grabbing(1)).toBe(true);
    const cmd = humanCommandFromTouch(t, aim);
    expect(cmd.flags & HumanFlag.GrabRight).toBeTruthy();
    expect(cmd.flags & HumanFlag.GrabLeft).toBe(0);
    t.up(1, 800);
    expect(t.grabbing(1)).toBe(false);
    expect(t.strike(1).seq).toBe(0);
  });

  it('a second finger on the same half is ignored', () => {
    const t = hands();
    t.down(1, 100, 200, 0);
    t.down(2, 150, 200, 0);
    expect(t.active).toBe(1);
  });

  it('virtual buttons set wave, stand, light and crouch flags', () => {
    const t = hands();
    t.setButton('wave', true);
    t.setButton('sitUp', true);
    t.setButton('interact', true);
    t.setButton('crouch', true);
    const f = humanCommandFromTouch(t, aim).flags;
    for (const flag of [HumanFlag.Wave, HumanFlag.Stand, HumanFlag.Interact, HumanFlag.Crouch])
      expect(f & flag).toBeTruthy();
    t.setButton('wave', false);
    expect(humanCommandFromTouch(t, aim).flags & HumanFlag.Wave).toBe(0);
  });

  it('clear drops fingers and buttons without firing anything', () => {
    const t = hands();
    t.down(1, 100, 200, 0);
    t.setButton('wave', true);
    t.clear();
    expect(t.active).toBe(0);
    expect(humanCommandFromTouch(t, aim).flags).toBe(0);
    expect(t.strike(0).seq).toBe(0);
  });

  it('gives the same quantized Command bytes as the mouse for the same hand state', () => {
    const t = hands();
    swipe(t, 1, 100, 200, 150, 100); // 3.75 heights per second
    const p = t.strike(0).lastPower;
    const touch = humanCommandFromTouch(t, aim);
    // The mouse after one release with the same power, no other input.
    const mouse = humanCommandFrom({
      aim,
      left: { heldMs: 0, seq: 1, lastPower: p },
      right: { heldMs: 0, seq: 0, lastPower: 0 },
      yaw: t.yaw,
    });
    expect(bytes(touch)).toEqual(bytes(mouse));
    // Power survives quantization to within one step.
    const back = decodeCommand(encodeCommand(touch));
    if (back.kind !== CommandKind.Human) throw new Error('wrong kind');
    expect(back.leftPower).toBeCloseTo(p, 3);
    expect(back.leftStrikeSeq).toBe(1);
  });

  it('a touch strike at charge power N is the Command a mouse hold of the same power gives', () => {
    const t = hands();
    swipe(t, 1, 600, 200, 100, 100); // right hand, 2.5 heights/s
    const p = t.strike(1).lastPower;
    const held = Math.round(p * 600);
    const mouse = humanCommandFrom({
      aim,
      left: { heldMs: 0, seq: 0, lastPower: 0 },
      right: { heldMs: 0, seq: 1, lastPower: chargePower(held) },
      yaw: t.yaw,
    });
    const touch = humanCommandFromTouch(t, aim);
    expect(touch.rightStrikeSeq).toBe(mouse.rightStrikeSeq);
    expect(touch.rightPower).toBeCloseTo(mouse.rightPower, 2);
  });
});

describe('MVP-CTRL-03 touch fly', () => {
  const look = [0, 0, -1] as const;
  const fly = () => {
    const f = new TouchFly();
    f.setViewport(W, H);
    return f;
  };

  it('full stick forward is the same Command as W', () => {
    const f = fly();
    f.stick.down(1, 100, 300);
    f.stick.move(1, 100, 300 - 400); // far past the radius
    const kb = flyCommandFrom({ keys: new Set(['KeyW']), look, landed: false, assistOff: false });
    expect(bytes(f.command(false, false))).toEqual(bytes(kb));
  });

  it('signals each skill tap once even between frames and does not repeat a hold', () => {
    const f = fly();
    let presses = 0;
    f.onSkill = () => presses++;
    f.setButton('skill', true);
    f.setButton('skill', false);
    f.setButton('skill', true);
    f.setButton('skill', true);
    expect(presses).toBe(2);
    f.clear();
    f.setButton('skill', true);
    expect(presses).toBe(3);
  });

  it('stick right and back give thrust on x and z; a part tilt gives a part thrust', () => {
    const f = fly();
    f.stick.down(1, 100, 300);
    f.stick.move(1, 100 + 1000, 300 + 1000);
    const c = f.command(false, false);
    expect(c.thrust[0]).toBeGreaterThan(0.6);
    expect(c.thrust[2]).toBeLessThan(-0.6);
    f.stick.up(1);
    expect(f.command(false, false).thrust).toEqual([0, 0, 0]);
    f.stick.down(2, 100, 300);
    f.stick.move(2, 100, 300 - 0.5 * 0.16 * H - 0.15 * 0.16 * H);
    expect(f.command(false, false).thrust[2]).toBeGreaterThan(0.3);
    expect(f.command(false, false).thrust[2]).toBeLessThan(0.7);
  });

  it('buttons match the keys: up, down, boost, buzz, land, and take-off when landed', () => {
    const f = fly();
    const kb = (keys: string[], landed = false) =>
      flyCommandFrom({ keys: new Set(keys), look: f.look(), landed, assistOff: false });
    f.setButton('up', true);
    expect(bytes(f.command(false, false))).toEqual(bytes(kb(['Space'])));
    f.setButton('up', false);
    f.setButton('down', true);
    expect(bytes(f.command(false, false))).toEqual(bytes(kb(['KeyC'])));
    f.setButton('down', false);
    f.setButton('boost', true);
    expect(f.command(false, false).flags & FlyFlag.Boost).toBeTruthy();
    expect(f.command(false, false).boost).toBe(1);
    f.setButton('boost', false);
    f.setButton('buzz', true);
    expect(bytes(f.command(false, false))).toEqual(bytes(kb(['KeyF'])));
    f.setButton('buzz', false);
    f.setButton('land', true);
    expect(f.command(false, false).flags & FlyFlag.Land).toBeTruthy();
    expect(f.command(true, false).flags & FlyFlag.TakeOff).toBeTruthy();
  });

  it('dragging on the right turns the look direction', () => {
    const f = fly();
    f.lookDown(3, 600, 200);
    f.lookMove(3, 700, 200);
    expect(f.yaw).toBeGreaterThan(0.5);
    const c = f.command(false, false);
    expect(c.look[0]).toBeGreaterThan(0.3);
    f.lookUp(3);
    f.lookMove(3, 100, 200);
    expect(f.command(false, false).look).toEqual(c.look);
  });
});

describe('MVP-CTRL-03 aim assist', () => {
  const origin = [0, 1, 0] as const;
  const dist = (a: Vec3Like, b: Vec3Like) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const ang = (a: Vec3Like, b: Vec3Like) => {
    const u: Vec3Like = [a[0] - origin[0], a[1] - origin[1], a[2] - origin[2]];
    const v: Vec3Like = [b[0] - origin[0], b[1] - origin[1], b[2] - origin[2]];
    const c = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v));
    return Math.acos(Math.min(1, c));
  };

  it('carries the shared camera angles even when touch assist bends the hand target', () => {
    const target = assistAim(origin, [0, 1, -1], [{ pos: [0.2, 1, -1], speed: 0.5 }]);
    const command = humanCommandFromTouch(hands(), target, -0.6);
    const gaze = { yaw: 0, pitch: 0 };
    const back = decodeCommand(encodeCommand(withHumanGaze(command, gaze)));
    if (back.kind !== CommandKind.Human) throw new Error('wrong kind');
    expect(back).toMatchObject(gaze);
    expect(back.leftTarget[0]).toBeGreaterThan(0);
  });

  it('turns the aim toward the nearest moving thing but never onto it', () => {
    const aimAt: Vec3Like = [0, 1, -1];
    const target: Vec3Like = [0.2, 1, -1];
    const out = assistAim(origin, aimAt, [{ pos: target, speed: 0.5 }]);
    expect(ang(out, target)).toBeLessThan(ang(aimAt, target));
    expect(ang(out, target)).toBeGreaterThan(0.3 * ang(aimAt, target));
    expect(dist(out, origin)).toBeCloseTo(dist(aimAt, origin), 9);
  });

  it('never turns more than the limit, and never hits, over many random cases', () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 2000; i++) {
      const a: Vec3Like = [rnd() - 0.5, 1 + rnd() * 0.5, -0.4 - rnd()];
      const tg: Vec3Like = [rnd() - 0.5, 1 + rnd() * 0.5, -0.4 - rnd()];
      const out = assistAim(origin, a, [{ pos: tg, speed: 1 }]);
      expect(ang(a, out)).toBeLessThanOrEqual(ASSIST_MAX_TURN + 1e-9);
      const before = ang(a, tg);
      if (before > 1e-6) expect(ang(out, tg)).toBeGreaterThan(0.39 * before);
    }
  });

  it('ignores still things, things outside the cone, and no targets', () => {
    const aimAt: Vec3Like = [0, 1, -1];
    expect(assistAim(origin, aimAt, [{ pos: [0.1, 1, -1], speed: 0 }])).toEqual(aimAt);
    expect(assistAim(origin, aimAt, [{ pos: [3, 1, 0], speed: 2 }])).toEqual(aimAt);
    expect(assistAim(origin, aimAt, [])).toEqual(aimAt);
  });
});
