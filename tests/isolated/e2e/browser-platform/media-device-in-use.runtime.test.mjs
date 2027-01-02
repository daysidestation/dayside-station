// A device's page while something that is no media is on the device: it says what, as Devices does, and fits.
import { expect, test } from '@playwright/test';
import { FILM, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

const practice = (more = {}) => ({
  id: 'piano.practice', schema: 'piano.practice', version: 1, label: 'Piano practice', primary: true,
  payload: { instrument: 'Piano', performing: false, exercise: 'A Slow Waltz in Three Parts for the Left Hand', cover: FILM.thumbnail },
  progress: [{ key: 'bars', kind: 'sequence', unit: 'items', noun: 'measure', direction: 'up', current: 17, total: 48, rate: 0, advancing: false, label: 'Second part', next: 'Third part' }],
  ...more,
});
const plain = practice({ payload: { instrument: 'Piano', performing: false, exercise: 'Scales' }, progress: undefined });
const ONS = { lesson: { state: 'idle', activity: practice() }, plain: { state: 'idle', activity: plain }, nothing: { state: 'idle' } };

for (const [width, height] of [[390, 780], [1280, 900]]) {
  test(`a device in use at ${width} px`, async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    for (const [name, said] of Object.entries(ONS)) {
      const visit = name === 'lesson' ? page : await page.context().newPage();
      await visit.setViewportSize({ width, height });
      const states = { 'den-tv': said };
      await serveHousehold(visit, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, everyDevice: true, states });
      await visit.goto('/library/devices/den-tv');
      const status = visit.getByTestId('peek-status');
      await expect(status).toHaveText(name === 'nothing' ? 'Nothing playing right now' : 'In use');
      if (name === 'lesson') {
        await expect(visit.getByTestId('peek-art')).toBeVisible();
        await expect(visit.getByTestId('peek-in-use')).toContainText('Measure 17 of 48 · Second part');
        await expect(visit.getByRole('progressbar')).toBeVisible();
      }
      if (name !== 'nothing') await expect(visit.getByText(/nothing playing/i)).toHaveCount(0);
      const seen = await visit.evaluate(() => {
        const box = (element) => element.getBoundingClientRect();
        const head = document.querySelector('.np-head--remote');
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          cut: [...head.querySelectorAll('*')].filter((part) => box(part).right > innerWidth + 1).length,
        };
      });
      expect(seen, name).toEqual({ overflow: 0, cut: 0 });
      if (process.env.RENDER_DIR) { await visit.waitForTimeout(1200); await visit.screenshot({ path: `${process.env.RENDER_DIR}/${name}-${width}-dark.png` }); }
      if (name === 'lesson') {
        // The lesson ends: the next report is without it, and the page is the idle one again with no reload.
        await visit.evaluate(() => { window.__sameLoad = true; });
        states['den-tv'] = { state: 'idle', revision: 8 };
        await expect(status).toHaveText('Nothing playing right now', { timeout: 20_000 });
        await expect(visit.getByTestId('peek-in-use')).toHaveCount(0);
        await expect(visit.getByTestId('peek-last-on')).toBeVisible();
        if (process.env.RENDER_DIR) await visit.screenshot({ path: `${process.env.RENDER_DIR}/ended-${width}-dark.png` });
        expect(await visit.evaluate(() => window.__sameLoad)).toBe(true);
      }
    }
  });
}
