import { test, expect } from '@playwright/test';
import { installStudyFixtures } from './fixtures.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const capture = async (page, view) => {
  if (process.env.STUDY_CAPTURES) {
    await page.screenshot({ path: process.env.STUDY_CAPTURES + '/' + view + '-' + page.viewportSize().width + '.png' });
  }
};

for (const [width, height, colorScheme] of [[1440, 900, 'light'], [390, 844, 'dark']]) {
  test.describe('Study ' + width, () => {
    test.use({ viewport: { width, height }, colorScheme, hasTouch: width === 390 });
    test('launches enabled apps and links back to the Study home', async ({ context, page }) => {
      await installStudyFixtures(context);
      await context.route('**/api/v1/auth/context', route => route.fulfill({ json: {
        needsSetup: false, browserAccess: { signedIn: true, apps: ['study', 'finance'] },
        featuresOff: [{ pages: ['/feed'], title: 'Feed' }],
      } }));
      await page.goto('/study?settings=1');
      const home = button(page, 'Dayside Study');
      const launcher = page.getByRole('dialog', { name: 'Dayside Station' });
      await expect(home).toHaveCSS('user-select', 'none');
      expect((await home.boundingBox()).height).toBeGreaterThanOrEqual(44);
      if (width === 390) await home.tap();
      else await home.click();
      await expect(launcher).toBeVisible();
      await expect(page).toHaveURL(/settings=1/);
      await expect(launcher.getByRole('link', { name: 'Finance' })).toBeVisible();
      await expect(launcher.getByRole('link', { name: /Admin|Feed/ })).toHaveCount(0);
      expect(await launcher.locator('.ds-launcher__apps').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(3);
      await capture(page, 'launcher');
      await page.keyboard.press('Escape');
      await expect(home).toBeFocused();
      await home.press('Enter');
      const current = launcher.getByRole('link', { name: 'Study' });
      await expect(current).toHaveAttribute('aria-current', 'page');
      await current.press('Enter');
      await expect(page).toHaveURL(/\/study$/);
      await page.goBack();
      await expect(page).toHaveURL(/settings=1/);
      await home.dblclick();
      await expect(page).toHaveURL(/\/study$/);
      await page.goBack();
      await expect(page).toHaveURL(/settings=1/);
      await home.press('Space');
      await launcher.getByRole('link', { name: 'Notes' }).click();
      await expect(page).toHaveURL(/\/notes$/);
    });

    test('shows next lessons, opens review and restores keyboard focus', async ({ context, page }) => {
      await installStudyFixtures(context);
      await page.goto('/study');
      await expect(page.getByText('Mark 1', { exact: true }).first()).toBeVisible();
      await expect(button(page, 'Curriculum')).toBeVisible();
      await capture(page, 'board');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const curriculum = button(page, 'Curriculum');
      await curriculum.focus();
      await curriculum.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      await capture(page, 'details');
      await page.goBack();
      await expect(curriculum).toBeFocused();
      const family = page.locator('section[aria-label="Family"]');
      await button(family, 'Read').click();
      await expect(page.getByText('As it is written in the prophets.')).toBeVisible();
      await capture(page, 'reader');
      await page.goBack();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await button(family, 'Mark complete').click();
      await expect(button(family, 'Undo')).toBeVisible();
      await button(family, 'Undo').click();
      await expect(family.getByText('Mark 1')).toBeVisible();
    });
    test('opens tile settings', async ({ context, page }) => {
      await installStudyFixtures(context);
      await page.goto('/study');
      await button(page, 'Study settings').click();
      await expect(button(page, 'Add Watchlist')).toBeVisible();
      await capture(page, 'editor');
      await button(page, 'Add Watchlist').click();
      await page.getByLabel('Watchlist', { exact: true }).selectOption('video');
      await page.getByLabel('Format', { exact: true }).selectOption('detailed');
      await capture(page, 'options');
      await page.getByText('Move tile', { exact: true }).click();
      await page.getByLabel('Position', { exact: true }).selectOption('row:0');
      await button(page, 'Move').click();
      if (width === 390) await page.keyboard.press('Escape');
      await button(page, 'Save').click();
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      await button(page, 'Done').click();
      await page.reload();
      await expect(button(page, 'Watch')).toBeVisible();
      await expect(page.locator('.study-watchlist').first()).toHaveAttribute('aria-label', 'Video course');
      await button(page, 'Watch').click();
      await expect.poll(() => page.locator('video').evaluateAll(nodes => nodes.some(node => node.currentTime > 0))).toBe(true);
    });
    for (const [option, title] of [['empty', 'No study watchlists yet'], ['unavailable', 'Layout unavailable']]) {
      test(option, async ({ context, page }) => {
        await installStudyFixtures(context, { [option]: true });
        await page.goto('/study');
        await expect(page.getByText(title, { exact: true })).toBeVisible();
        await capture(page, option);
      });
    }
  });
}

test('keeps the draft open when another device saved first', async ({ context, page }) => {
  await installStudyFixtures(context, { conflict: true });
  await page.goto('/study');
  await button(page, 'Study settings').click();
  await button(page, 'Add Watchlist').click();
  await page.getByLabel('Watchlist', { exact: true }).selectOption('video');
  await button(page, 'Save').click();
  await expect(page.getByText('Layout changed elsewhere.')).toBeVisible();
  await expect(page.getByLabel('Watchlist', { exact: true })).toHaveValue('video');
  await expect(button(page, 'Reload')).toBeVisible();
});

test('guards dirty Study settings through either app home action', async ({ context, page }) => {
  await installStudyFixtures(context);
  await page.goto('/study?settings=1');
  await button(page, 'Add Watchlist').click();
  const trigger = button(page, 'Dayside Study');
  await trigger.dblclick();
  await button(page, 'Stay').click();
  await expect(page).toHaveURL(/settings=1/);
  await trigger.click();
  await page.getByRole('link', { name: 'Study', exact: true }).click();
  await button(page, 'Discard').click();
  await expect(page).toHaveURL(/\/study$/);
});
