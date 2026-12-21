import { expect, test, type Page } from '@playwright/test';
import { CommandKind, HumanFlag } from '@hvf/core';
import { startMatch } from './flow.ts';

async function open(page: Page, query = 'seed=7') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?' + query);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  return errors;
}

const tick = (page: Page) => page.evaluate(() => Number(document.body.dataset['simTick']));

test('Kill Cam plays the sandbox strike, freezes the worker and skips on a new key', async ({
  page,
}) => {
  const errors = await open(page, 'sandbox&seed=5');
  const body = page.locator('body');
  await page.keyboard.press('F9');
  await expect(body).toHaveAttribute('data-fly-pos', '1.2000,0.5540,-1.6800', { timeout: 15_000 });
  await expect
    .poll(() =>
      page.evaluate(() => document.pointerLockElement === document.querySelector('#game')),
    )
    .toBe(true);
  // A relative pointer move aims from the bed at the nightstand. Charge and release a real strike.
  await page.evaluate(() =>
    document.dispatchEvent(new MouseEvent('mousemove', { movementX: 50, movementY: 0 })),
  );
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(950);
  await expect.poll(() => tick(page), { timeout: 15_000 }).toBeGreaterThan(300);
  await page.mouse.up({ button: 'right' });
  await expect(body).toHaveAttribute('data-cinematic', 'kill-cam', { timeout: 10_000 });
  await expect(body).toHaveAttribute('data-hits', '1');
  const stopped = await tick(page);
  await page.waitForTimeout(850);
  expect(await tick(page)).toBe(stopped);
  await expect(body).toHaveAttribute('data-cinematic', 'kill-cam');
  await page.keyboard.press('KeyK');
  await expect(body).not.toHaveAttribute('data-cinematic', 'kill-cam', { timeout: 2_000 });
  await expect.poll(() => tick(page)).toBeGreaterThan(stopped);
  expect(errors).toEqual([]);
});

test('Web Audio starts on the first gesture and keeps a single running context', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const contexts: AudioContext[] = [];
    Object.assign(window, { contexts });
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options);
        contexts.push(this);
      }
    };
  });
  const errors = await open(page);
  const states = () =>
    page.evaluate(() =>
      (window as unknown as Window & { contexts: AudioContext[] }).contexts.map((c) => c.state),
    );
  expect(await states()).toEqual([]);
  await page.getByRole('button', { name: 'Chơi', exact: true }).click();
  await expect.poll(states).toEqual(['running']);
  await page.getByRole('button', { name: 'Bắt đầu', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-match-phase', 'playing', {
    timeout: 15_000,
  });
  expect(await states()).toEqual(['running']);
  expect(errors).toEqual([]);
});

test('a quick Q tap activates the selected fly skill after the countdown', async ({ page }) => {
  const errors = await open(page);
  await page.getByRole('button', { name: 'Chơi', exact: true }).click();
  await page.getByRole('button', { name: 'Ruồi', exact: true }).click();
  const fruitFly = page.getByRole('button', { name: 'Ruồi trái cây', exact: true });
  await fruitFly.click();
  await expect(fruitFly).toHaveAttribute('aria-pressed', 'true');
  const description = page.locator('#skill-description');
  await expect(description).toContainText('Tạo 3 bản sao');
  await expect(description).toContainText('Hồi chiêu 18 giây');
  await page.getByRole('button', { name: 'Bắt đầu', exact: true }).click();
  const hud = page.locator('#fly-skill');
  await expect(hud).toHaveAttribute('data-state', 'ready', { timeout: 15_000 });
  await expect(hud).toHaveAttribute('data-species', 'fruitfly');
  await expect(hud).toContainText('Phân thân');
  await expect(hud.locator('kbd')).toHaveText('Q');
  await page.keyboard.press('KeyQ');
  await expect(hud).toHaveAttribute('data-state', /active|cooldown/);
  expect(errors).toEqual([]);
});

test('gamepad B activates the armor and the HUD switches to the pad binding', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [
        {
          connected: true,
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 17 }, (_, i) => {
            const pressed = i === 1 && document.body?.dataset['pressB'] === 'true';
            return { pressed, value: pressed ? 1 : 0 };
          }),
        },
      ],
    });
  });
  const errors = await open(page);
  await page.getByRole('button', { name: 'Chơi', exact: true }).click();
  await page.getByRole('button', { name: 'Ruồi', exact: true }).click();
  await page.getByRole('button', { name: 'Nhặng xanh', exact: true }).click();
  await page.getByRole('button', { name: 'Bắt đầu', exact: true }).click();
  const hud = page.locator('#fly-skill');
  await expect(hud).toHaveAttribute('data-state', 'ready', { timeout: 15_000 });
  await expect(hud).toHaveAttribute('data-species', 'bluebottle');
  await page.evaluate(() => {
    document.body.dataset['pressB'] = 'true';
  });
  await expect(hud.locator('kbd')).toHaveText('B');
  await expect(hud).toHaveAttribute('data-state', /active|cooldown/);
  expect(errors).toEqual([]);
});

test.describe('Touch', () => {
  test.use({ hasTouch: true, viewport: { width: 844, height: 390 } });
  test('the fly skill button triggers the default dash and starts its cooldown', async ({
    page,
  }) => {
    const errors = await open(page);
    await startMatch(page, 'Ruồi', 3);
    const hud = page.locator('#fly-skill');
    await expect(hud).toHaveAttribute('data-state', 'ready', { timeout: 15_000 });
    await expect(hud).toHaveAttribute('data-species', 'housefly');
    await page.locator('#touch').getByRole('button', { name: 'Kỹ năng', exact: true }).tap();
    await expect(hud).toHaveAttribute('data-state', 'cooldown');
    expect(errors).toEqual([]);
  });

  test('holding the wave button sends a human Command and lifting clears it', async ({ page }) => {
    await page.addInitScript(
      ({ kind, flag }) => {
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (
          this: Worker,
          ...args: [
            Parameters<Worker['postMessage']>[0],
            (Transferable[] | StructuredSerializeOptions)?,
          ]
        ) {
          const m = args[0];
          if (
            m.type === 'command' &&
            m.agent === 0 &&
            m.command instanceof Int16Array &&
            m.command.byteLength === 32 &&
            (m.command[0] & 3) === kind
          ) {
            document.body.dataset['waveCommand'] = String(Boolean(m.command[1] & flag));
          }
          return Reflect.apply(send, this, args);
        };
      },
      { kind: CommandKind.Human, flag: HumanFlag.Wave },
    );
    const errors = await open(page);
    await startMatch(page, 'Người', 3);
    const body = page.locator('body');
    await expect(body).toHaveAttribute('data-match-phase', 'playing', { timeout: 15_000 });
    await expect(body).toHaveAttribute('data-quality', 'mobile');
    const wave = page.locator('#touch').getByRole('button', { name: 'Xua tay', exact: true });
    await expect(wave).toBeVisible();
    const rect = await wave.boundingBox();
    if (!rect) throw new Error('No touch target');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }],
    });
    await expect(body).toHaveAttribute('data-device', 'touch');
    await expect(body).toHaveAttribute('data-wave-command', 'true');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(body).toHaveAttribute('data-wave-command', 'false');
    await cdp.detach();
    expect(errors).toEqual([]);
  });
});

test('menu to pause, resume, timed result and play again', async ({ page }) => {
  // Shorten only the clock in the worker's start message. The match, score and result are real.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      this: Worker,
      ...args: [
        Parameters<Worker['postMessage']>[0],
        (Transferable[] | StructuredSerializeOptions)?,
      ]
    ) {
      const m = args[0];
      if (m.type === 'start' && m.mode === 'match') {
        document.body.dataset['starts'] = String(Number(document.body.dataset['starts'] ?? 0) + 1);
        args[0] = { ...m, durationSeconds: 6 };
      }
      return Reflect.apply(send, this, args);
    };
  });
  const errors = await open(page);
  const body = page.locator('body');
  await startMatch(page, 'Người', 3);
  await expect(body).toHaveAttribute('data-match-phase', 'playing', { timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#screen-paused')).toBeVisible();
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(body).toHaveAttribute('data-paused', 'false');
  const result = page.locator('#screen-result');
  await expect(result).toBeVisible({ timeout: 25_000 });
  await expect(body).toHaveAttribute('data-result', 'fly:timeout');
  await expect(body).toHaveAttribute('data-score', /^-?\d+$/);
  await result.getByRole('button', { name: 'Chơi lại', exact: true }).click();
  await expect(result).toBeHidden();
  await expect(body).toHaveAttribute('data-starts', '2');
  await expect(body).not.toHaveAttribute('data-result', /.+/);
  await expect(body).toHaveAttribute('data-countdown-shown', 'true', { timeout: 10_000 });
  await expect(body).toHaveAttribute('data-match-phase', 'playing', { timeout: 15_000 });
  expect(errors).toEqual([]);
});
