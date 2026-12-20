import { expect, test, type Page } from '@playwright/test';

/** Phase 1 M2 in a real browser: the human's light switch and the props in the pose buffer. */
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

async function hold(page: Page, key: string, ms = 300): Promise<void> {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
}

test('MVP-HAND-09: sitting up in bed, E turns the nightlight on and off', async ({ page }) => {
  const errors = await open(page);
  await page.getByRole('button', { name: '3 phút' }).click();
  await page.getByRole('button', { name: 'Chơi vai người', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-match-phase', 'playing', {
    timeout: 15_000,
  });
  await expect(page.locator('body')).toHaveAttribute('data-lights', 'off');
  await hold(page, 'Space');
  await expect(page.locator('#hint')).toHaveText('Bấm Space để đứng dậy, WASD để đi', {
    timeout: 5_000,
  });
  await hold(page, 'KeyE');
  await expect(page.locator('body')).toHaveAttribute('data-lights', 'nightlight', {
    timeout: 5_000,
  });
  await hold(page, 'KeyE');
  await expect(page.locator('body')).toHaveAttribute('data-lights', 'off', { timeout: 5_000 });
  expect(errors).toEqual([]);
});
