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
  // At full power the fingers spread and a fly can survive in a gap between them, so this aim puts
  // the fly well inside a finger: a few pixels either way still hit.
  await page.evaluate(() =>
    document.dispatchEvent(new MouseEvent('mousemove', { movementX: 78, movementY: -3 })),
  );
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(950);
  await expect.poll(() => tick(page), { timeout: 15_000 }).toBeGreaterThan(300);
  // The clip lasts about 6 s, but on a CI machine every Playwright call can take 2 s. So the page
  // itself watches the clip, and presses the skip key, on one clock.
  const watched = page.evaluate(async () => {
    const data = document.body.dataset;
    const until = async (done: () => boolean, ms: number): Promise<boolean> => {
      const end = performance.now() + ms;
      while (!done() && performance.now() < end) await new Promise(requestAnimationFrame);
      return done();
    };
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const playing = () => data['cinematic'] === 'kill-cam';
    const started = await until(playing, 20_000);
    const t0 = performance.now();
    await sleep(100); // the snapshot of the last ticks arrives just after the clip
    const stopped = Number(data['simTick']);
    await sleep(850);
    const later = Number(data['simTick']);
    const stillPlaying = playing();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyK', key: 'k' }));
    const skipped = await until(() => !playing(), 10_000);
    const playedMs = performance.now() - t0;
    const resumed = await until(() => Number(data['simTick']) > later, 10_000);
    return { started, stopped, later, stillPlaying, skipped, playedMs, resumed };
  });
  await page.mouse.up({ button: 'right' });
  const seen = await watched;
  expect(seen).toMatchObject({ started: true, stillPlaying: true, skipped: true, resumed: true });
  expect(seen.later).toBe(seen.stopped);
  // Gone before its natural end: the key skipped it.
  expect(seen.playedMs).toBeLessThan(5_000);
  await expect(body).toHaveAttribute('data-hits', '1');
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
    await expect(page.locator('#anger .hud-goal:visible')).toHaveText(/\S/);
    const skill = page.locator('#touch [data-action="skill"]');
    await expect(skill).toHaveAttribute('data-state', 'ready');
    await expect(skill).toHaveAccessibleName('Kỹ năng');
    const target = await skill.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const clear = ['clock', 'meals'].every((id) => {
        const bar = document.getElementById(id)?.getBoundingClientRect();
        if (!bar?.width || !bar.height) return false;
        return (
          box.top >= bar.bottom ||
          box.bottom <= bar.top ||
          box.left >= bar.right ||
          box.right <= bar.left
        );
      });
      return { size: Math.min(box.width, box.height), clear };
    });
    expect(target.size).toBeGreaterThanOrEqual(44);
    expect(target.clear).toBe(true);
    await skill.tap();
    await Promise.all([
      expect(hud).toHaveAttribute('data-state', 'cooldown'),
      expect(skill).toHaveAttribute('data-state', 'cooldown'),
      expect(skill).toHaveAccessibleName('Kỹ năng'),
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('#rotate')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-paused', 'true');
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.locator('#rotate')).toBeHidden();
    await expect(page.locator('body')).toHaveAttribute('data-paused', 'false');
    await expect(skill).toBeVisible();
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
    await expect(page.locator('#crosshair')).toBeVisible();
    await expect(page.locator('#fly-skill')).toBeHidden();
    // The middle fifth stays clear for two-handed gestures. Exclude the pause button at the top.
    const sides = await page.locator('#touch button').evaluateAll((buttons) =>
      buttons
        .map((b) => b.getBoundingClientRect())
        .filter((r) => r.top > innerHeight / 2)
        .map((r) => {
          if (r.right <= innerWidth * 0.4) return 'left';
          if (r.left >= innerWidth * 0.6) return 'right';
          return 'middle';
        })
        .sort(),
    );
    expect(sides).toEqual(['left', 'left', 'right', 'right']);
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
  const liveHud = page.locator('#clock:visible, #anger:visible, #score:visible');
  await expect(liveHud).toHaveCount(0);
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(body).toHaveAttribute('data-paused', 'false');
  await expect(liveHud).toHaveCount(3);
  await expect(page.locator('#pranks li')).toHaveCount(3);
  const result = page.locator('#screen-result');
  await expect(result).toBeVisible({ timeout: 25_000 });
  await expect(result.locator('#result-stars i')).toHaveCount(3);
  await expect(result.locator('#result-pranks li')).toHaveCount(3);
  await expect(body).toHaveAttribute('data-result', 'human:slept');
  await expect(body).toHaveAttribute('data-score', /^-?\d+$/);
  await result.getByRole('button', { name: 'Chơi lại', exact: true }).click();
  await expect(result).toBeHidden();
  await expect(body).toHaveAttribute('data-starts', '2');
  await expect(body).not.toHaveAttribute('data-result', /.+/);
  await expect(body).toHaveAttribute('data-countdown-shown', 'true', { timeout: 10_000 });
  await expect(body).toHaveAttribute('data-match-phase', 'playing', { timeout: 15_000 });
  expect(errors).toEqual([]);
});
