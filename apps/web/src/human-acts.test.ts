import { describe, expect, it } from 'vitest';
import { HumanActs, ROAR_AT, type Stage } from './human-acts.ts';

const live: Stage = { now: 10, shot: null, winner: null, lying: false };

describe('which Blender performance the human plays', () => {
  it('reacts with the face only while the hands can still hit the fly', () => {
    const acts = new HumanActs();
    expect(acts.pick(live)).toBeNull();
    acts.onEvent({ type: 'FlyLanded', tick: 1, fly: 1, surfaceId: 'wall' }, 9);
    expect(acts.pick(live)).toBeNull();
    acts.onEvent({ type: 'FlyLanded', tick: 1, fly: 1, surfaceId: 'face:0' }, 9.5);
    expect(acts.pick(live)).toEqual({ name: 'flinch', time: 0.5, wholeBody: false });
    acts.onEvent({ type: 'SelfSlap', tick: 2, human: 0, hand: 'left', speed: 4 }, 10);
    expect(acts.pick(live)).toEqual({ name: 'wince', time: 0, wholeBody: false });
    acts.reset();
    expect(acts.pick(live)).toBeNull();
  });

  it('roars with the whole body in the rage replay, but not lying down', () => {
    const acts = new HumanActs();
    const shot = { kind: 'rage', elapsed: ROAR_AT + 1 };
    expect(acts.pick({ ...live, shot: { kind: 'rage', elapsed: 0 } })).toBeNull();
    expect(acts.pick({ ...live, shot })).toEqual({ name: 'roar', time: 1, wholeBody: true });
    expect(acts.pick({ ...live, shot, lying: true })?.wholeBody).toBe(false);
    expect(acts.pick({ ...live, shot: { kind: 'kill-cam', elapsed: 2 } })).toBeNull();
  });

  it('celebrates or gives up at the end, from its start each time', () => {
    const acts = new HumanActs();
    expect(acts.pick({ ...live, winner: 'human' })).toMatchObject({ name: 'victory', time: 0 });
    const later = acts.pick({ ...live, now: 10.5, winner: 'human' });
    expect(later).toMatchObject({ name: 'victory', time: 0.5, wholeBody: true });
    acts.reset();
    expect(acts.pick({ ...live, winner: 'fly' })).toMatchObject({ name: 'give-up', time: 0 });
  });
});
