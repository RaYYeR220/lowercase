import { expect, test } from '@playwright/test';

// Runs against the emulator build (`npm run e2e`): Firebase emulators + `vite preview --mode emulators`.
// Playwright's Chromium has no on-device model, so this covers the fallback path judges without Nano see.

test('demo family: seeded thread, rules highlights, threat stop, send with a hash', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try it as Maya' }).first().click();
  await expect(page).toHaveURL(/\/app$/, { timeout: 30_000 });

  // The server seeds two weeks of history; every message carries its place in the hash chain.
  await expect(page.locator('.msg')).toHaveCount(16, { timeout: 30_000 });
  await expect(page.getByText('#16')).toBeVisible();

  // No ready on-device model here (Playwright's Chromium reports it as downloadable): the header says so.
  await expect(page.locator('.app-head .chip').first()).toContainText(/can be downloaded|no on-device model/);

  const box = page.getByRole('textbox', { name: 'Message' });

  // A threat is caught by code, never rewritten, and the composer pauses.
  await box.fill("Pick Leo up Fri 6pm or you'll regret it.");
  await expect(page.getByRole('alert')).toContainText('lowercase never rewrites threats');
  await expect(page.getByText('Calmer version')).toHaveCount(0);

  // A hostile draft gets rules highlights and locked facts immediately.
  await box.fill('You ALWAYS change things last minute. Pick up Leo Fri at 5pm and pay me $51.60.');
  await expect(page.locator('.hl-heat').first()).toBeVisible();
  await expect(page.locator('.fact-chip')).toHaveCount(4);

  // Send: one check is attempted (the emulator project has no cloud model), then the message goes out.
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.msg-mine .bubble').last()).toContainText('Pick up Leo Fri at 5pm', { timeout: 15_000 });
  await expect(page.getByText('#17')).toBeVisible({ timeout: 15_000 });

  // Under the hood lists the routing table and the AI receipts.
  await page.getByRole('button', { name: 'Under the hood' }).click();
  await expect(page.getByRole('complementary', { name: 'Under the hood' })).toContainText('What runs where');
  await expect(page.locator('.receipts li').first()).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();

  // Calendar shows the 2-2-3 month; the record verifies on the device.
  await page.getByRole('tab', { name: 'Calendar' }).click();
  await expect(page.locator('.cal-day').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Record' }).click();
  await page.getByRole('button', { name: 'Verify this record' }).click();
  await expect(page.getByRole('status')).toContainText('Verified: 17 messages');
});
