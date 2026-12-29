import { test, expect } from '@playwright/test';

const url = '/tests/_fixtures/school/rewards-controls/';
async function positionUnderlying(page) {
  const rect = await page.getByRole('button', { name: 'Close rewards' }).boundingBox();
  await page.locator('#under').evaluate((button, { x, y, width, height }) => Object.assign(button.style, {
    left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px`, right: 'auto',
  }), rect);
  return rect;
}
for (const touch of [false, true]) {
  test.describe(touch ? 'touch' : 'mouse', () => {
    test.use({ viewport: { width: 1280, height: 800 }, hasTouch: touch, isMobile: touch });
    test('close completes without activating the button underneath', async ({ page }) => {
      await page.goto(url);
      const rect = await positionUnderlying(page);
      if (touch) await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
      else await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.locator('#under')).toHaveText('Log book 0');
      if (touch) await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
      else await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await expect(page.locator('#under')).toHaveText('Log book 1');
    });
  });
}
for (const viewport of [{ width: 1280, height: 800 }, { width: 640, height: 360 }]) test(`square reward footprints and a large close control at ${viewport.width}×${viewport.height}`, async ({ page }) => {
  await page.setViewportSize(viewport); await page.goto(url);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Available balance')).toContainText('24');
  await expect(dialog.getByLabel('Weekly earnings')).toContainText('37 Silver earned');
  for (const icon of ['.ec-balance svg', '.ec-weekly strong svg']) {
    const box = await dialog.locator(icon).first().boundingBox();
    expect(box.width).toBeCloseTo(box.height, 0);
  }
  const close = await page.getByRole('button', { name: 'Close rewards' }).boundingBox();
  expect(close.width).toBeGreaterThanOrEqual(44);
  expect(close.height).toBeGreaterThanOrEqual(44);
});
for (const key of ['Enter', 'Space', 'Escape']) test(`${key} closes and returns focus to the opener`, async ({ page }) => {
  await page.goto(url); await expect(page.getByRole('button', { name: 'Close rewards' })).toBeFocused();
  await page.keyboard.press(key); await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#under')).toBeFocused();
});

for (const viewport of [{ width: 320, height: 812 }, { width: 390, height: 844 }]) {
  test(`portrait totals stay inside the dialog at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(url);
    const dialog = await page.getByRole('dialog').boundingBox();
    const contents = page.locator('.ec-totals, .ec-weekly, .ec-balance');
    await expect(contents).toHaveCount(3);
    for (const element of await contents.all()) {
      const box = await element.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(dialog.x);
      expect(box.x + box.width).toBeLessThanOrEqual(dialog.x + dialog.width);
      expect(box.y).toBeGreaterThanOrEqual(dialog.y);
      expect(box.y + box.height).toBeLessThanOrEqual(dialog.y + dialog.height);
    }
  });
}
