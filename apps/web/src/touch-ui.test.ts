import { describe, expect, it } from 'vitest';
import { MIN_TOUCH_TARGET } from '@hvf/input';
import { layoutButtons, touchLabels, visibleFlyTargets, type ButtonRect } from './touch-ui.ts';

describe('MVP-CTRL-03 virtual buttons', () => {
  const screens: [number, number][] = [
    [568, 320],
    [640, 360],
    [844, 390],
    [932, 430],
    [1180, 820],
  ];

  it('are never smaller than 44 x 44 and stay inside the screen', () => {
    for (const [w, h] of screens) {
      for (const [n, anchor, cols] of [
        [4, 'center', 4],
        [touchLabels().fly.length, 'right', 3],
      ] as const) {
        for (const r of layoutButtons(n, w, h, anchor, cols)) {
          expect(r.size).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
          expect(r.x).toBeGreaterThanOrEqual(0);
          expect(r.y).toBeGreaterThanOrEqual(0);
          expect(r.x + r.size).toBeLessThanOrEqual(w);
          expect(r.y + r.size).toBeLessThanOrEqual(h);
        }
      }
    }
  });

  it('do not overlap each other', () => {
    for (const [w, h] of screens) {
      const rs = layoutButtons(touchLabels().fly.length, w, h, 'right', 3);
      for (let i = 0; i < rs.length; i++) {
        for (let j = i + 1; j < rs.length; j++) {
          const a = rs[i] as ButtonRect;
          const b = rs[j] as ButtonRect;
          const apart =
            a.x + a.size <= b.x ||
            b.x + b.size <= a.x ||
            a.y + a.size <= b.y ||
            b.y + b.size <= a.y;
          expect(apart).toBe(true);
        }
      }
    }
  });

  it('offers decoys to aim assist and omits a camouflaged target', () => {
    const sandfly = { species: 'sandfly', skillTicks: 1, clones: [] } as const;
    const position = { x: 1, y: 2, z: 3 };
    expect(visibleFlyTargets(sandfly, position)).toEqual([]);
    expect(visibleFlyTargets({ ...sandfly, skillTicks: 0 }, position)).toEqual([[1, 2, 3]]);
    const clones = [
      [4, 5, 6],
      [5, 6, 7],
      [6, 7, 8],
    ] as const;
    expect(visibleFlyTargets({ species: 'fruitfly', skillTicks: 5, clones }, position)).toEqual([
      [1, 2, 3],
      ...clones,
    ]);
  });
});
