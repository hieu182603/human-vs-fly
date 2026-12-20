import { expect, test } from '@playwright/test';

test('opens the app, draws a three.js canvas and runs the sim worker', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

  const canvas = page.locator('canvas#game');
  await expect(canvas).toBeVisible();
  const size = await canvas.evaluate((c: HTMLCanvasElement) => ({ w: c.width, h: c.height }));
  expect(size.w).toBeGreaterThan(0);
  expect(size.h).toBeGreaterThan(0);

  const backend = await page.locator('body').getAttribute('data-backend');
  expect(['webgpu', 'webgl2']).toContain(backend);

  // The worker must be ticking: more than 0.5 s of sim time within a few seconds.
  await expect
    .poll(async () => Number(await page.locator('body').getAttribute('data-sim-tick')), {
      timeout: 15_000,
    })
    .toBeGreaterThan(60);

  expect(errors).toEqual([]);
});
