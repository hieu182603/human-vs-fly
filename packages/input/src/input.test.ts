import { describe, expect, it } from 'vitest';
import { CommandKind, FlyFlag, HumanFlag, decodeCommand, encodeCommand } from '@hvf/core';
import {
  AIM_RANGE_MIN,
  CLAP_WINDOW_MS,
  DEFAULT_FLY_KEYS,
  DEFAULT_HUMAN_KEYS,
  GamepadTracker,
  HandButtons,
  PAD,
  PAD_LOOK_SPEED,
  chargePower,
  findDuplicateKeys,
  findReservedKeys,
  flyCommandFrom,
  flyCommandFromPad,
  humanCommandFrom,
  humanCommandFromPad,
  humanKeysDown,
  lookVector,
  stick,
} from './index.ts';

describe('default bindings', () => {
  it('never use browser-reserved keys such as Ctrl', () => {
    expect(findReservedKeys(DEFAULT_HUMAN_KEYS)).toEqual([]);
    expect(findReservedKeys(DEFAULT_FLY_KEYS)).toEqual([]);
  });

  it('flags a reserved key when one is bound', () => {
    expect(findReservedKeys({ ...DEFAULT_FLY_KEYS, down: ['ControlLeft'] })).toEqual([
      'ControlLeft',
    ]);
  });

  it('bind every action to at least one input', () => {
    for (const b of [...Object.values(DEFAULT_HUMAN_KEYS), ...Object.values(DEFAULT_FLY_KEYS)]) {
      expect(b.length).toBeGreaterThan(0);
    }
  });
});

describe('MVP-CTRL-01 keyboard and mouse to Command', () => {
  const look = [0, 0, -1] as const;
  const fly = (keys: string[], landed = false) =>
    flyCommandFrom({ keys: new Set(keys), look, landed, assistOff: false });

  it('maps WASD, Space and C to thrust in the fly frame', () => {
    expect(fly(['KeyW']).thrust).toEqual([0, 0, 1]);
    expect(fly(['KeyS']).thrust).toEqual([0, 0, -1]);
    expect(fly(['KeyD']).thrust).toEqual([1, 0, 0]);
    expect(fly(['KeyA']).thrust).toEqual([-1, 0, 0]);
    expect(fly(['Space']).thrust).toEqual([0, 1, 0]);
    expect(fly(['KeyC']).thrust).toEqual([0, -1, 0]);
    expect(fly(['KeyW', 'KeyS']).thrust).toEqual([0, 0, 0]);
  });

  it('maps Shift to boost, F to buzz, and E or Space to take-off only when landed', () => {
    expect(fly(['ShiftLeft']).flags & FlyFlag.Boost).toBeTruthy();
    expect(fly(['KeyF']).flags & FlyFlag.Buzz).toBeTruthy();
    expect(fly(['KeyE']).flags & FlyFlag.TakeOff).toBe(0);
    expect(fly(['KeyE'], true).flags & FlyFlag.TakeOff).toBeTruthy();
    expect(fly(['Space'], true).flags & FlyFlag.TakeOff).toBeTruthy();
    expect(
      flyCommandFrom({ keys: new Set(), look, landed: false, assistOff: true }).flags &
        FlyFlag.AssistOff,
    ).toBeTruthy();
  });

  it('turns a mouse hold into strike power and a release into a new strike counter', () => {
    expect(chargePower(0)).toBe(0);
    expect(chargePower(300)).toBeCloseTo(0.5, 9);
    expect(chargePower(2000)).toBe(1);
    const held = humanCommandFrom({
      aim: [0.1, 0.2, -0.5],
      left: { heldMs: 300, seq: 2, lastPower: 0 },
      right: { heldMs: 0, seq: 5, lastPower: 0.25 },
    });
    expect(held.flags & HumanFlag.StrikeLeft).toBeTruthy();
    expect(held.flags & HumanFlag.StrikeRight).toBe(0);
    expect(held.leftPower).toBeCloseTo(0.5, 9);
    expect(held.rightPower).toBe(0.25);
    expect(held.leftStrikeSeq).toBe(2);
    expect(held.rightStrikeSeq).toBe(5);
    // Survives the 32-byte encoding exactly.
    const back = decodeCommand(encodeCommand(held));
    if (back.kind !== CommandKind.Human) throw new Error('wrong kind');
    expect(back.rightStrikeSeq).toBe(5);
    expect(back.leftTarget).toEqual([0.1, 0.2, -0.5]);
  });

  it('builds a unit look vector from yaw and pitch', () => {
    const [x, y, z] = lookVector(0.7, -0.4);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
    expect(lookVector(0, 0)).toEqual([0, 0, -1]);
  });
});

describe('MVP-CTRL-01 rebindable keys', () => {
  const look = [0, 0, -1] as const;
  it('uses a rebound key at once and drops the old one', () => {
    const keys = { ...DEFAULT_FLY_KEYS, forward: ['ArrowUp'] };
    const cmd = (k: string[]) =>
      flyCommandFrom({ keys: new Set(k), look, landed: false, assistOff: false }, keys);
    expect(cmd(['ArrowUp']).thrust[2]).toBe(1);
    expect(cmd(['KeyW']).thrust[2]).toBe(0);
  });

  it('lands with E in flight, takes off with E when landed', () => {
    const f = (landed: boolean) =>
      flyCommandFrom({ keys: new Set(['KeyE']), look, landed, assistOff: false });
    expect(f(false).flags & FlyFlag.Land).toBeTruthy();
    expect(f(false).flags & FlyFlag.TakeOff).toBe(0);
    expect(f(true).flags & FlyFlag.TakeOff).toBeTruthy();
    expect(f(true).flags & FlyFlag.Land).toBe(0);
  });

  it('reports keys bound twice in one map', () => {
    expect(findDuplicateKeys(DEFAULT_FLY_KEYS)).toEqual([]);
    expect(findDuplicateKeys(DEFAULT_HUMAN_KEYS)).toEqual([]);
    expect(findDuplicateKeys({ ...DEFAULT_FLY_KEYS, buzz: ['KeyE'] })).toEqual(['KeyE']);
  });

  it('sits the human up with Space', () => {
    expect(humanKeysDown(new Set(['Space'])).sitUp).toBe(true);
    const cmd = humanCommandFrom({
      aim: [0, 0, -0.5],
      left: { heldMs: 0, seq: 0, lastPower: 0 },
      right: { heldMs: 0, seq: 0, lastPower: 0 },
      sitUp: true,
    });
    expect(cmd.flags & HumanFlag.Stand).toBeTruthy();
  });
});

describe('MVP-CTRL-02 gamepad', () => {
  function pad(over: { axes?: number[]; buttons?: Record<number, number> } = {}) {
    const buttons = Array.from({ length: 17 }, (_, i) => {
      const v = over.buttons?.[i] ?? 0;
      return { pressed: v > 0.5, value: v };
    });
    return { axes: over.axes ?? [0, 0, 0, 0], buttons };
  }
  const look = [0, 0, -1] as const;

  it('ignores stick drift inside the dead zone and rescales the rest', () => {
    expect(stick(0.1, -0.05)).toEqual([0, 0]);
    expect(stick(1, 0)[0]).toBeCloseTo(1, 9);
    expect(stick(0, -0.575)[1]).toBeCloseTo(-0.5, 9);
  });

  it('flies with the left stick, RT up, LT down, A boost, Y buzz, X land and take off', () => {
    const c = flyCommandFromPad(
      pad({ axes: [0.6, -1, 0, 0], buttons: { [PAD.RT]: 0.8, [PAD.A]: 1, [PAD.Y]: 1 } }),
      look,
      false,
      false,
    );
    // Full tilt diagonally: the stick vector is clamped to length 1.
    expect(c.thrust[2]).toBeCloseTo(1 / Math.hypot(0.6, 1), 6);
    expect(c.thrust[0]).toBeGreaterThan(0.3);
    expect(c.thrust[1]).toBeCloseTo(0.8, 6);
    expect(c.flags & FlyFlag.Boost).toBeTruthy();
    expect(c.flags & FlyFlag.Buzz).toBeTruthy();
    expect(flyCommandFromPad(pad({ buttons: { [PAD.LT]: 1 } }), look, false, false).thrust[1]).toBe(
      -1,
    );
    expect(
      flyCommandFromPad(pad({ buttons: { [PAD.X]: 1 } }), look, false, false).flags & FlyFlag.Land,
    ).toBeTruthy();
    expect(
      flyCommandFromPad(pad({ buttons: { [PAD.X]: 1 } }), look, true, false).flags &
        FlyFlag.TakeOff,
    ).toBeTruthy();
  });

  it('turns the view with the right stick at the set speed', () => {
    const t = new GamepadTracker();
    for (let i = 0; i < 60; i++) t.update(pad({ axes: [0, 0, 1, 0] }), 1 / 60);
    expect(t.yaw).toBeCloseTo(PAD_LOOK_SPEED * (1 - 0), 6);
    expect(t.pitch).toBe(0);
  });

  it('strikes on trigger release with the deepest pressure as power', () => {
    const t = new GamepadTracker();
    t.update(pad({ buttons: { [PAD.RT]: 0.3 } }), 1 / 60);
    expect(t.strike(1).heldMs).toBeGreaterThan(0);
    expect(t.strike(1).charge).toBeCloseTo(0.3, 6);
    t.update(pad({ buttons: { [PAD.RT]: 0.7 } }), 1 / 60);
    t.update(pad({ buttons: { [PAD.RT]: 0.4 } }), 1 / 60);
    expect(t.strike(1).seq).toBe(0);
    t.update(pad({ buttons: { [PAD.RT]: 0 } }), 1 / 60);
    const s = t.strike(1);
    expect(s.seq).toBe(1);
    expect(s.lastPower).toBeCloseTo(0.7, 6);
    const cmd = humanCommandFromPad(pad(), t, [0, 0, -0.5]);
    expect(cmd.rightStrikeSeq).toBe(1);
    expect(cmd.rightPower).toBeCloseTo(0.7, 4);
    expect(cmd.leftStrikeSeq).toBe(0);
    // Survives encoding, so the sim sees exactly the same strike.
    const back = decodeCommand(encodeCommand(cmd));
    if (back.kind !== CommandKind.Human) throw new Error('wrong kind');
    expect(back.rightStrikeSeq).toBe(1);
  });

  it('moves the aim near and far with LB and RB inside its range', () => {
    const t = new GamepadTracker();
    for (let i = 0; i < 300; i++) t.update(pad({ buttons: { [PAD.LB]: 1 } }), 1 / 60);
    expect(t.aimRange).toBe(AIM_RANGE_MIN);
    for (let i = 0; i < 30; i++) t.update(pad({ buttons: { [PAD.RB]: 1 } }), 1 / 60);
    expect(t.aimRange).toBeCloseTo(AIM_RANGE_MIN + 0.5, 6);
  });

  it('reports Start, right stick click and A once per press', () => {
    const t = new GamepadTracker();
    t.update(pad({ buttons: { [PAD.Start]: 1, [PAD.RS]: 1 } }), 1 / 60);
    expect(t.justPressed(PAD.Start)).toBe(true);
    expect(t.justPressed(PAD.RS)).toBe(true);
    t.update(pad({ buttons: { [PAD.Start]: 1, [PAD.RS]: 1 } }), 1 / 60);
    expect(t.justPressed(PAD.Start)).toBe(false);
    expect(
      humanCommandFromPad(pad({ buttons: { [PAD.A]: 1 } }), t, [0, 0, -0.5]).flags &
        HumanFlag.Stand,
    ).toBeTruthy();
  });
});

describe('M2 hand gestures (MVP-CTRL-01, MVP-HAND-03..05, 09)', () => {
  it('both mouse buttons within 150 ms clap once and strike with neither hand', () => {
    const b = new HandButtons();
    b.press(0, 1000);
    b.press(1, 1000 + CLAP_WINDOW_MS);
    expect(b.clapSeq).toBe(1);
    expect(b.button(0, 1200).heldMs).toBe(0);
    b.release(0, 1300);
    b.release(1, 1310);
    expect(b.button(0, 1400).seq).toBe(0);
    expect(b.button(1, 1400).seq).toBe(0);
  });

  it('a second button later than 150 ms is its own strike, not a clap', () => {
    const b = new HandButtons();
    b.press(0, 1000);
    b.press(1, 1000 + CLAP_WINDOW_MS + 1);
    expect(b.clapSeq).toBe(0);
    b.release(0, 1400);
    b.release(1, 1500);
    expect(b.button(0, 1600)).toMatchObject({ seq: 1 });
    expect(b.button(1, 1600)).toMatchObject({ seq: 1 });
    expect(b.button(0, 1600).lastPower).toBeCloseTo(chargePower(400), 9);
  });

  it('Shift + click grabs while held, and its release is no strike', () => {
    const b = new HandButtons();
    b.press(1, 1000, true);
    expect(b.grabbing(1)).toBe(true);
    expect(b.button(1, 1100).heldMs).toBe(0);
    b.release(1, 1200);
    expect(b.grabbing(1)).toBe(false);
    expect(b.button(1, 1300).seq).toBe(0);
  });

  it('keys and gestures become one human Command: clap, grab, wave, crouch, E, WASD and facing', () => {
    const keys = humanKeysDown(new Set(['KeyQ', 'KeyC', 'KeyE', 'KeyW', 'KeyD']));
    expect(keys).toMatchObject({ wave: true, crouch: true, interact: true, move: [1, 1] });
    const cmd = humanCommandFrom({
      aim: [0, 0.3, -0.5],
      left: { heldMs: 0, seq: 0, lastPower: 0 },
      right: { heldMs: 0, seq: 0, lastPower: 0 },
      clapSeq: 3,
      grabLeft: true,
      wave: keys.wave,
      crouch: keys.crouch,
      interact: keys.interact,
      move: keys.move,
      yaw: 0.5,
    });
    const back = decodeCommand(encodeCommand(cmd));
    if (back.kind !== CommandKind.Human) throw new Error('wrong kind');
    expect(back.clapSeq).toBe(3);
    expect(back.flags & HumanFlag.GrabLeft).toBeTruthy();
    expect(back.flags & HumanFlag.Wave).toBeTruthy();
    expect(back.flags & HumanFlag.Crouch).toBeTruthy();
    expect(back.flags & HumanFlag.Interact).toBeTruthy();
    expect(back.move?.[0]).toBeCloseTo(1, 3);
    expect(back.yaw).toBeCloseTo(0.5, 3);
  });

  it('gamepad: LT and RT together clap; X grabs, Y waves, B crouches, D-pad up uses a switch', () => {
    const t = new GamepadTracker();
    const pad = (buttons: Record<number, number>, axes = [0, 0, 0, 0]) => ({
      axes,
      buttons: Array.from({ length: 17 }, (_, i) => ({
        pressed: (buttons[i] ?? 0) > 0.5,
        value: buttons[i] ?? 0,
      })),
    });
    t.update(pad({ [PAD.LT]: 0.8 }), 1 / 60);
    t.update(pad({ [PAD.LT]: 0.8, [PAD.RT]: 0.8 }), 1 / 60);
    expect(t.clapSeq).toBe(1);
    t.update(pad({}), 1 / 60);
    expect(t.strike(0).seq).toBe(0);
    expect(t.strike(1).seq).toBe(0);
    const cmd = humanCommandFromPad(
      pad({ [PAD.X]: 1, [PAD.Y]: 1, [PAD.B]: 1, [PAD.Up]: 1 }, [0, -1, 0, 0]),
      t,
      [0, 0, -0.5],
    );
    expect(cmd.clapSeq).toBe(1);
    expect(cmd.flags & HumanFlag.GrabRight).toBeTruthy();
    expect(cmd.flags & HumanFlag.Wave).toBeTruthy();
    expect(cmd.flags & HumanFlag.Crouch).toBeTruthy();
    expect(cmd.flags & HumanFlag.Interact).toBeTruthy();
    expect(cmd.move?.[1]).toBeCloseTo(1, 6);
  });
});
