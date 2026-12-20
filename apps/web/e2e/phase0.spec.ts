import { expect, test } from '@playwright/test';
import { startMatch } from './flow.ts';

test('MVP-TECH-01: the browser worker gives the same scripted-match hash as Node', async ({
  page,
}) => {
  await page.goto('/?selftest');
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-selftest-hash', /\d+/, { timeout: 60_000 });
  const got = await body.getAttribute('data-selftest-hash');
  const expected = await body.getAttribute('data-selftest-expected');
  expect(got).toBe(expected);
});

test('fly role: after the countdown the fly climbs with Space', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?seed=1');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await startMatch(page, 'Ruồi');
  await expect(page.locator('body')).toHaveAttribute('data-match-phase', 'playing', {
    timeout: 15_000,
  });
  const y = async (): Promise<number> =>
    Number((await page.locator('body').getAttribute('data-fly-pos'))?.split(',')[1] ?? NaN);
  const before = await y();
  await page.keyboard.down('Space');
  await page.waitForTimeout(800);
  await page.keyboard.up('Space');
  await expect.poll(y, { timeout: 5_000 }).toBeGreaterThan(before + 0.2);
  expect(errors).toEqual([]);
});
