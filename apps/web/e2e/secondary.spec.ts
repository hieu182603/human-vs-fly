import { expect, test } from '@playwright/test';

test('a missing model offers a working retry before the menu is mounted', async ({ page }) => {
  await page.route('**/models/**', (route) => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.locator('#boot-error')).toContainText('Chưa tải được phòng', {
    timeout: 30000,
  });
  await page.unroute('**/models/**');
  await page.locator('#error-retry').click();
  await expect(page.locator('#btn-play')).toBeVisible({ timeout: 30000 });
});

test('a rebound key appears in the guide, with settings and secondary menus reachable on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/');
  const back = page.getByRole('button', { name: 'Quay lại', exact: true });
  await expect(page.locator('#btn-settings')).toBeVisible({ timeout: 30000 });
  await page.locator('#btn-settings').click();
  const group = page.getByLabel('Nhóm cài đặt');
  await group.selectOption('audio');
  await expect(page.locator('#set-volume-master')).toBeVisible();
  await group.selectOption('controls');
  await page.locator('[aria-controls="keys-fly"]').click();
  const skill = page.locator('#keys-fly').getByRole('button', { name: /^Kỹ năng/ });
  await skill.click();
  await page.keyboard.press('KeyP');
  await expect(skill).toHaveText('P');
  await back.click();
  await page.locator('#btn-tutorial').click();
  await page.getByRole('button', { name: 'Ruồi', exact: true }).click();
  await expect(
    page.locator('.page[data-role=fly] tr').filter({ hasText: 'Kỹ năng' }).locator('td'),
  ).toHaveText('P');
  await page.getByRole('button', { name: 'Cảm ứng', exact: true }).click();
  await expect(page.locator('.page[data-role=fly]')).toContainText('Nút Kỹ năng');
  await back.click();
  await page.locator('#btn-about').click();
  await page.locator('[aria-controls="licenses-images"]').click();
  await expect(page.locator('#licenses-images')).toContainText('menu.png');
  await back.click();
  await page.locator('#btn-hosting').click();
  await expect(page.locator('#screen-hosting')).toContainText('Bản xem trước');
  await page.getByRole('button', { name: 'Xem thử phòng chờ' }).click();
  await expect(page.locator('#screen-lobby')).toContainText('Mã minh họa');
  await back.click();
  await expect(page.locator('#screen-hosting')).toBeVisible();
  await back.click();
  await expect(page.locator('#btn-play')).toBeFocused();
});
