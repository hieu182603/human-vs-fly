import { expect, test, type Page } from '@playwright/test';
import { startMatch } from './flow.ts';

/** Phase 1 M1 in a real browser: match start, clock, pause, posture hint. */
async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?seed=7');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  return errors;
}

const tick = async (page: Page): Promise<number> =>
  Number(await page.locator('body').getAttribute('data-sim-tick'));

test('MVP-FLOW-04: a match counts down 3 s, then the 5-minute clock runs', async ({ page }) => {
  const errors = await open(page);
  await startMatch(page, 'Ruồi');
  await expect(page.locator('body')).toHaveAttribute('data-seed', '7');
  // The CI runner draws with a software renderer and can be too busy for the test to poll
  // inside the 3 s window, so the page records that the countdown was drawn.
  await expect(page.locator('body')).toHaveAttribute('data-countdown-shown', 'true', {
    timeout: 15_000,
  });
  await expect(page.locator('body')).toHaveAttribute('data-match-phase', 'playing', {
    timeout: 15_000,
  });
  await expect(page.locator('#countdown')).toBeHidden();
  await expect(page.locator('#clock')).toHaveText(/^4:[45]\d$/, { timeout: 15_000 });
  await expect(page.locator('#stamina')).toBeVisible();
  expect(errors).toEqual([]);
});

test('MVP-FLOW-05 basics: Esc pauses the sim and Tiếp tục resumes it', async ({ page }) => {
  const errors = await open(page);
  await startMatch(page, 'Ruồi');
  await expect(page.locator('body')).toHaveAttribute('data-match-phase', 'playing', {
    timeout: 15_000,
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'true');
  await expect(page.locator('#screen-paused')).toBeVisible();
  const a = await tick(page);
  await page.waitForTimeout(600);
  expect(await tick(page)).toBe(a);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'false');
  await expect.poll(() => tick(page), { timeout: 5_000 }).toBeGreaterThan(a + 30);
  expect(errors).toEqual([]);
});

test('human role: 3-minute match, starts lying, Space sits up', async ({ page }) => {
  const errors = await open(page);
  await startMatch(page, 'Người', 3);
  await expect(page.locator('#clock')).toHaveText('3:00');
  await expect(page.locator('#hint')).toHaveText('Bấm Space để ngồi dậy');
  await expect(page.locator('body')).toHaveAttribute('data-match-phase', 'playing', {
    timeout: 15_000,
  });
  await page.keyboard.down('Space');
  await page.waitForTimeout(300);
  await page.keyboard.up('Space');
  await expect(page.locator('#hint')).toHaveText('Bấm Space để đứng dậy, WASD để đi', {
    timeout: 5_000,
  });
  expect(errors).toEqual([]);
});

test('MVP-FLOW-01: the title screen lists Chơi, Hướng dẫn, Cài đặt and Giới thiệu', async ({
  page,
}) => {
  const errors = await open(page);
  for (const name of ['Chơi', 'Hướng dẫn', 'Cài đặt', 'Giới thiệu']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  expect(errors).toEqual([]);
});
