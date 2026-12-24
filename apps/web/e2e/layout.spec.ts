import { expect, test, type Locator } from '@playwright/test';

/** Large text may scroll vertically. All controls must still fit across the screen. */
async function checkTargets(screen: Locator, touch: boolean) {
  const issues = await screen.evaluate(
    (root, minSize) => {
      const invalid: string[] = [];
      if (root.scrollWidth > root.clientWidth + 1) invalid.push(root.id);
      for (const button of root.querySelectorAll('button')) {
        const rect = button.getBoundingClientRect();
        if (
          rect.left < -1 ||
          rect.right > innerWidth + 1 ||
          rect.width < minSize ||
          rect.height < minSize ||
          button.scrollWidth > button.clientWidth + 1 ||
          button.scrollHeight > button.clientHeight + 1 ||
          getComputedStyle(button).color === 'rgba(0, 0, 0, 0)'
        )
          invalid.push(button.innerText);
      }
      return invalid;
    },
    touch ? 44 : 1,
  );
  expect(issues).toEqual([]);
}

/** The menus fit every window shape: nothing a match needs may sit outside the window. */
for (const [width, height] of [
  [2560, 1080],
  [1868, 899],
  [1024, 768],
  [667, 375],
  [568, 320],
  [390, 844],
] as const) {
  test.describe(() => {
    const touch = width > height && width <= 667;
    test.use({ viewport: { width, height }, hasTouch: touch });

    test(`title and setup fit ${width}x${height}`, async ({ page }) => {
      await page.goto('/');
      const title = page.locator('#screen-title');
      const play = page.locator('#btn-play');
      const setup = page.locator('#screen-setup');
      const back = page.locator('#setup-back');
      await expect(play).toBeVisible({ timeout: 30_000 });
      await expect(play).toBeFocused();
      await expect(title.getByRole('button')).toHaveCount(5);
      await expect(title.getByRole('button', { name: /Chơi cùng bạn/ })).toContainText('Xem thử');
      if (width > height) {
        const box = await title.boundingBox();
        expect(box?.width).toBeGreaterThan(width * 0.8);
        expect(box?.height).toBeGreaterThan(height * 0.8);
      }

      for (const scale of width === 568 ? [1, 1.5] : [1]) {
        await page.evaluate((s) => {
          document.documentElement.style.setProperty('--text-scale', String(s));
        }, scale);
        await checkTargets(title, touch);
        for (const button of await title.getByRole('button').all())
          await expect(button).toBeInViewport({ ratio: 0.99 });

        if (touch) await play.tap();
        else {
          await page.keyboard.press('Tab');
          await expect(title.getByRole('button', { name: 'Hướng dẫn' })).toBeFocused();
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Enter');
        }
        await expect(setup).toBeVisible();
        await expect(page.locator('#btn-start')).toBeFocused();
        await checkTargets(setup, touch);
        await expect(setup.locator('.species-list button')).toHaveCount(4);
        if (touch) {
          const roles = setup.getByRole('group', { name: 'Vai' });
          const goal = page.locator('#setup-goal');
          await roles.getByRole('button', { name: 'Ruồi' }).tap();
          await expect(setup.getByText('Loài ruồi', { exact: true })).toBeVisible();
          await expect(goal).not.toBeEmpty();
          const flyGoal = await goal.innerText();
          const species = setup.getByRole('button', { name: 'Ruồi trái cây' });
          await species.tap();
          const human = roles.getByRole('button', { name: 'Người' });
          await human.tap();
          await expect(human).toHaveAttribute('aria-pressed', 'true');
          await expect(species).toHaveAttribute('aria-pressed', 'true');
          await expect(setup.getByText('Ruồi đối thủ', { exact: true })).toBeVisible();
          await expect(goal).not.toHaveText(flyGoal);
          await checkTargets(setup, touch);
        }
        await expect(page.locator('#btn-start')).toBeInViewport({ ratio: 0.99 });
        await expect(back).toBeInViewport({ ratio: 0.99 });
        if (touch) await back.tap();
      }
      if (touch) {
        await page.locator('#btn-tutorial').tap();
        await expect(page.getByRole('button', { name: 'Cảm ứng', exact: true })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
      }
    });
  });
}
