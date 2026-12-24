import { describe, expect, it } from 'vitest';
import { SIM_HZ } from '@hvf/core';
import { MIN_TOUCH_TARGET } from '@hvf/input';
import {
  layoutButtons,
  touchLabels,
  touchSkillStatus,
  visibleFlyTargets,
  type ButtonRect,
} from './touch-ui.ts';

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
        [touchLabels().human.length, 'split', 4],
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

  it('leaves the middle free for swipes, with two buttons under each thumb', () => {
    for (const [w, h] of screens) {
      const layout = layoutButtons(touchLabels().human.length, w, h, 'split');
      expect(layout.filter((r) => r.x + r.size <= w * 0.4)).toHaveLength(2);
      expect(layout.filter((r) => r.x >= w * 0.6)).toHaveLength(2);
      expect(layout.every((r) => r.y + r.size === h - 12)).toBe(true);
      for (let i = 1; i < layout.length; ++i) {
        const prev = layout[i - 1] as ButtonRect;
        expect(layout[i]?.x).toBeGreaterThanOrEqual(prev.x + prev.size + 8);
      }
    }
  });

  it('keeps the skill grid compact on the smallest landscape phone', () => {
    const buttons = layoutButtons(6, 568, 320, 'right', 3);
    const left = Math.min(...buttons.map((b) => b.x));
    const top = Math.min(...buttons.map((b) => b.y));
    expect(568 - 12 - left).toBe(160);
    expect(320 - 12 - top).toBe(104);
    expect(layoutButtons(6, 844, 390, 'right', 3)[0]?.size).toBe(55);
    expect(layoutButtons(6, 1180, 820, 'right', 3)[0]?.size).toBe(62);
  });

  it('shows the species action, then its active, cooldown and blocked states', () => {
    const ready = { species: 'bluebottle', skillTicks: 0, cooldownTicks: 0, mode: 0 } as const;
    expect(touchSkillStatus(ready)).toMatchObject({ state: 'ready', label: 'Giáp' });
    expect(
      touchSkillStatus({ ...ready, skillTicks: SIM_HZ / 2, cooldownTicks: SIM_HZ * 15 }),
    ).toMatchObject({ state: 'active', label: '0,5 s' });
    expect(touchSkillStatus({ ...ready, cooldownTicks: SIM_HZ + 1 })).toMatchObject({
      state: 'cooldown',
      label: '2 s',
      text: 'Hồi sau 2 giây',
    });
    expect(touchSkillStatus({ ...ready, mode: 3 })).toMatchObject({
      state: 'blocked',
      label: 'Khóa',
    });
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
