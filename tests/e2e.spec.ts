import { expect, test } from '@playwright/test';

test('default AM graph loads and evaluates', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.react-flow')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Sine Source' })).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: 'AM Modulator' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'File' })).toBeVisible();
});
