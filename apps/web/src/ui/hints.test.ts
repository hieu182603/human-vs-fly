import { describe, expect, it } from 'vitest';
import { SIM_HZ } from '@hvf/core';
import { defaultSave, markHintSeen } from '@hvf/sim/rules';
import { MatchHints } from './hints.ts';
import { mergeBindings } from './keybinds.ts';

type Input = Parameters<MatchHints['show']>[0];

function frame(patch: Partial<Input> = {}): Input {
  return {
    role: 'human',
    device: 'kbm',
    save: defaultSave(),
    bindings: mergeBindings({}),
    ticksLeft: 300 * SIM_HZ,
    countdown: false,
    posture: 'lying',
    postureReady: true,
    light: null,
    flyMode: 0,
    exhausted: false,
    nearHead: false,
    angry: false,
    blocked: false,
    ...patch,
  };
}

describe('MatchHints', () => {
  it('teaches both steps of standing up in one lesson and respects the saved marker', () => {
    const hints = new MatchHints();
    const i = frame({ countdown: true });
    expect(hints.show(i)).toEqual({ text: 'Bấm Space để ngồi dậy', seen: 'human.standUp' });
    i.save = markHintSeen(i.save, 'human.standUp');
    expect(new MatchHints().show(i)).toEqual({ text: '' });
    i.countdown = false;
    i.posture = 'sitting';
    expect(hints.show({ ...i, postureReady: false })).toEqual({ text: '' });
    expect(hints.show(i)).toEqual({ text: 'Bấm Space để đứng dậy, WASD để đi' });
    i.bindings = mergeBindings({ 'human.sitUp': 'KeyX', 'human.forward': 'KeyZ' });
    expect(hints.show(i).text).toBe('Bấm X để đứng dậy, ZASD để đi');
    expect(hints.show({ ...i, device: 'pad' }).text).toBe('Bấm A để đứng dậy');
    expect(hints.show({ ...i, device: 'touch' }).text).toBe('Bấm nút Đứng dậy');
    expect(hints.show({ ...i, posture: 'standing' })).toEqual({ text: '' });
  });

  it('keeps a light prompt local to the switch and teaches aiming after eight seconds', () => {
    const hints = new MatchHints();
    const i = frame({ posture: 'standing', bindings: mergeBindings({ 'human.light': 'KeyL' }) });
    expect(hints.show({ ...i, light: 'đèn ngủ' })).toEqual({
      text: 'L · Bật tắt đèn ngủ',
      seen: 'human.light',
    });
    expect(hints.show(i)).toEqual({ text: '' });
    expect(hints.show({ ...i, ticksLeft: 291 * SIM_HZ }).seen).toBe('human.aim');
  });

  it('uses confirmed soft stuns and missed strikes, without needing hidden fly positions', () => {
    const hints = new MatchHints();
    const i = frame({ posture: 'standing' });
    hints.observe({ type: 'FlyStunned', tick: 1, fly: 1, cause: 'air-push' });
    expect(hints.show(i)).toEqual({ text: '' });
    hints.observe({ type: 'FlyStunned', tick: 2, fly: 1, cause: 'soft' });
    expect(hints.show({ ...i, blocked: true })).toEqual({ text: '' });
    expect(hints.show(i).seen).toBe('human.softSurface');
    hints.observe({ type: 'StrikeMissed', tick: 3, human: 0, hand: 'left' });
    expect(hints.show({ ...i, ticksLeft: 295 * SIM_HZ }).seen).toBe('human.clap');
    for (const tick of [700, 800])
      hints.observe({ type: 'StrikeMissed', tick, human: 0, hand: 'right' });
    expect(hints.show({ ...i, ticksLeft: 290 * SIM_HZ }).seen).toBe('human.grab');
  });

  it('uses the simulation clock and counts only flight time for movement lessons', () => {
    const hints = new MatchHints();
    const i = frame({
      role: 'fly',
      bindings: mergeBindings({ 'fly.up': 'KeyR', 'fly.land': 'KeyL', 'fly.boost': 'KeyZ' }),
    });
    const after = (seconds: number, patch: Partial<Input> = {}) =>
      hints.show({ ...i, ticksLeft: (300 - seconds) * SIM_HZ, ...patch });
    expect(after(0, { countdown: true }).seen).toBe('fly.fly');
    expect(after(0).seen).toBeUndefined();
    expect(after(0, { device: 'touch' }).text).toContain('Kéo bên trái');
    expect(after(20, { flyMode: 1 })).toEqual({ text: '' });
    expect(after(21)).toEqual({ text: '' });
    expect(after(27)).toEqual({ text: 'R để lên, C để xuống', seen: 'fly.altitude' });
    expect(after(33).text).toContain('Giữ L');
    expect(after(41).text).toContain('Giữ Z');
  });

  it('defers tips for alerts, ignores distant targets and keeps exhaustion independent of tips', () => {
    const hints = new MatchHints();
    const i = frame({
      role: 'fly',
      bindings: mergeBindings({ 'fly.buzz': 'KeyV' }),
      save: markHintSeen(defaultSave(), 'fly.fly'),
    });
    expect(hints.show(i)).toEqual({ text: '' });
    i.nearHead = true;
    expect(hints.show({ ...i, blocked: true })).toEqual({ text: '' });
    expect(hints.show(i).text).toContain('Bấm V');
    i.nearHead = false;
    expect(hints.show(i)).toEqual({ text: '' });
    i.angry = true;
    i.save.settings.hints = false;
    expect(hints.show(i)).toEqual({ text: '' });
    expect(hints.show({ ...i, exhausted: true }).text).toContain('Hết thể lực');
    i.save.settings.hints = true;
    expect(hints.show(i).seen).toBe('fly.hide');
  });
});
