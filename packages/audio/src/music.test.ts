import { describe, expect, it } from 'vitest';
import {
  MUSIC_CROSSFADE_SECONDS,
  MUSIC_DUCK_MAX_DB,
  MUSIC_DUCK_RADIUS_M,
  MusicDirector,
  duckStep,
  musicDuckDb,
  selectMusicTrack,
} from './music.ts';
import { buzzDirection, ringSlot, ringSlotAngle } from './direction.ts';

describe('MVP-AUD-05 ducking', () => {
  it('is 0 dB at 50 cm and beyond, -12 dB at the head, and never louder than that', () => {
    expect(musicDuckDb(MUSIC_DUCK_RADIUS_M)).toBe(0);
    expect(musicDuckDb(2)).toBe(0);
    expect(musicDuckDb(0)).toBe(-MUSIC_DUCK_MAX_DB);
    expect(musicDuckDb(-1)).toBe(-MUSIC_DUCK_MAX_DB);
    expect(musicDuckDb(0.25)).toBeCloseTo(-6, 9);
  });
  it('gets quieter as the fly comes closer', () => {
    let prev = 1;
    for (let d = 0.6; d >= 0; d -= 0.01) {
      const db = musicDuckDb(d);
      expect(db).toBeLessThanOrEqual(prev === 1 ? 0 : prev + 1e-12);
      prev = db;
    }
  });
  it('ducks fast and recovers slowly, without overshooting', () => {
    expect(duckStep(0, -12, 0.1)).toBeCloseTo(-6, 9);
    expect(duckStep(0, -3, 1)).toBe(-3);
    expect(duckStep(-12, 0, 0.1)).toBeCloseTo(-10.8, 9);
    expect(duckStep(-1, 0, 5)).toBe(0);
  });
});

describe('MVP-AUD-05 track choice and crossfade', () => {
  it('picks the track for the emotion level, the rage and the menu', () => {
    const m = (annoyanceLevel: number, rageActive = false) =>
      selectMusicTrack({ scene: 'match', annoyanceLevel, rageActive });
    expect(selectMusicTrack({ scene: 'menu', annoyanceLevel: 4, rageActive: true })).toBe('menu');
    expect([0, 1, 2].map((l) => m(l))).toEqual(['calm', 'calm', 'calm']);
    expect([3, 4].map((l) => m(l))).toEqual(['tense', 'tense']);
    expect(m(4, true)).toBe('rage');
    // Rage clock over (or never started): back to the level's track.
    expect(m(2, false)).toBe('calm');
  });

  it('crossfades over 2 s with constant power, and a change in mid-fade carries on from there', () => {
    const d = new MusicDirector();
    const calm = { scene: 'match', annoyanceLevel: 0, rageActive: false } as const;
    for (let i = 0; i < 300; i++) d.update(calm, 1 / 60);
    expect(d.update(calm, 1 / 60).get('calm')).toBeCloseTo(1, 9);
    const tense = { ...calm, annoyanceLevel: 3 };
    let g = d.update(tense, 0);
    let t = 0;
    while (t < MUSIC_CROSSFADE_SECONDS - 1e-9) {
      g = d.update(tense, 1 / 60);
      t += 1 / 60;
      const power = (g.get('calm') ?? 0) ** 2 + (g.get('tense') ?? 0) ** 2;
      expect(power).toBeCloseTo(1, 6);
    }
    expect(g.get('tense')).toBeCloseTo(1, 6);
    expect(g.get('calm')).toBeCloseTo(0, 6);
    // Switch back half way: the calm track returns from where it was.
    d.update({ ...calm, rageActive: true }, 1);
    const mid = d.update({ ...calm, rageActive: true }, 0);
    expect(mid.get('tense')).toBeCloseTo(Math.sqrt(0.5), 6);
    expect(mid.get('rage')).toBeCloseTo(Math.sqrt(0.5), 6);
    const back = d.update(calm, 0.5);
    expect(back.get('calm')).toBeGreaterThan(0);
    expect(d.current).toBe('calm');
  });
});

describe('MVP-A11Y-02 buzz direction indicator', () => {
  it('points at the source within 15 degrees (it is exact) for 2,000 random placements', () => {
    let seed = 1;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    for (let n = 0; n < 2000; n++) {
      const l = { x: rnd() * 4 - 2, z: rnd() * 4 - 2, yaw: (rnd() * 2 - 1) * Math.PI };
      // Build the source by walking `bearing` away from the facing (right-hand side positive).
      const bearing = (rnd() * 2 - 1) * Math.PI;
      const dist = 0.2 + rnd() * 3;
      const heading = l.yaw + bearing;
      const sx = l.x + Math.sin(heading) * dist;
      const sz = l.z - Math.cos(heading) * dist;
      const r = buzzDirection(l, sx, sz);
      let diff = Math.abs(r.angle - bearing);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      expect(diff).toBeLessThan((15 * Math.PI) / 180);
      expect(r.distance).toBeCloseTo(dist, 9);
      const slots = 16;
      let slotDiff = Math.abs(ringSlotAngle(ringSlot(r.angle, slots), slots) - bearing);
      if (slotDiff > Math.PI) slotDiff = 2 * Math.PI - slotDiff;
      expect(slotDiff).toBeLessThanOrEqual(Math.PI / slots + 1e-9);
    }
  });
  it('ahead is 0, right of the listener is positive, behind is +-PI', () => {
    const l = { x: 0, z: 0, yaw: 0 };
    expect(buzzDirection(l, 0, -1).angle).toBeCloseTo(0, 9);
    expect(buzzDirection(l, 1, 0).angle).toBeCloseTo(Math.PI / 2, 9);
    expect(Math.abs(buzzDirection(l, 0, 1).angle)).toBeCloseTo(Math.PI, 9);
  });
});
