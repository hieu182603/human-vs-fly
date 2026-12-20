import type { Page } from '@playwright/test';

/**
 * Menu flow since M6: title "Chơi" -> setup (role and length chips) -> "Bắt đầu".
 * Labels come from apps/web/src/l10n/vi.json.
 */
export async function startMatch(
  page: Page,
  role: 'Người' | 'Ruồi',
  minutes?: 3 | 5 | 10,
): Promise<void> {
  await page.getByRole('button', { name: 'Chơi', exact: true }).click();
  await page
    .getByRole('group', { name: 'Vai' })
    .getByRole('button', { name: role, exact: true })
    .click();
  if (minutes !== undefined) {
    await page
      .getByRole('group', { name: 'Độ dài trận' })
      .getByRole('button', { name: `${minutes} phút`, exact: true })
      .click();
  }
  await page.getByRole('button', { name: 'Bắt đầu', exact: true }).click();
}
