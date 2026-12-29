// The Library capture: loads each page of the sample household under each set
// of conditions and writes what it measured. It never fails on a measurement.
// A failure here means the harness could not measure; `run.mjs` judges the
// numbers and reports the two apart.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { judgeCollection, judgeOverflow, layoutShiftScore } from './judgements.mjs';
import { collectArt, loadEveryPicture, measureTopBar, observeConditions, picturesSettled, recordLayoutShifts, watchConditions } from './pageProbes.mjs';
import { CONDITION_SETS, SCREENSHOT_MARKS_MS, SWEEP, VIEWPORTS } from './plan.mjs';
import { PAGES, serveHousehold } from './worstCaseHousehold.fixture.mjs';

const OUT = process.env.LIBRARY_CAPTURE_OUT;
const COMMIT = process.env.LIBRARY_CAPTURE_COMMIT ?? 'unknown';
const DIRTY = process.env.LIBRARY_CAPTURE_DIRTY === '1';
if (!OUT) throw new Error('Run this through `npm run capture:library`: it sets where the results go.');

test.describe.configure({ mode: 'parallel' });
test.use({ serviceWorkers: 'block' });

const write = (folder, name, value) => {
  mkdirSync(path.join(OUT, folder), { recursive: true });
  writeFileSync(path.join(OUT, folder, name), `${JSON.stringify(value, null, 2)}\n`);
};

const detail = (failure, images) => {
  if (failure.code !== 'distorted-undeclared') return failure.code === 'boxes-differ-undeclared' ? `${failure.boxShapes} box shapes` : `${failure.naturalShapes} natural shapes`;
  const image = images[failure.image];
  const share = failure.cropped > 0 ? `cropped ${Math.round(failure.cropped * 100)}%` : `stretched ${Math.round(failure.stretched * 100)}%`;
  return `${image.src} ${image.naturalWidth}x${image.naturalHeight} drawn ${image.boxWidth}x${image.boxHeight} (${image.fit}): ${share}`;
};

for (const conditions of CONDITION_SETS) {
  for (const target of PAGES) {
    for (const viewport of VIEWPORTS) {
      test(`${conditions.id} · ${target.name} · ${viewport.width}`, async ({ page, baseURL }) => {
        test.setTimeout(60_000);
        await page.setViewportSize(viewport);
        const { unanswered, delivered } = await serveHousehold(page, new URL(baseURL).origin, conditions);
        await page.addInitScript(recordLayoutShifts);
        await page.addInitScript(watchConditions);

        await page.goto(target.url, { waitUntil: 'commit' });
        const shots = [];
        for (const mark of SCREENSHOT_MARKS_MS) {
          const now = await page.evaluate(() => performance.now());
          if (mark > now) await page.waitForTimeout(mark - now);
          const file = path.join('screenshots', conditions.id, `${target.id}-${viewport.width}-${String(mark).padStart(5, '0')}ms.png`);
          const takenAt = Math.round(await page.evaluate(() => performance.now()));
          await page.screenshot({ path: path.join(OUT, file) });
          shots.push({ at: mark, takenAt, file });
        }
        const seen = await page.evaluate(observeConditions);
        // The page must have become itself, or nothing above measured it.
        await expect(page.getByTestId(target.ready)).toBeVisible();

        const shifts = await page.evaluate(() => window.__libraryCaptureShifts);
        const layoutShift = {
          ...layoutShiftScore(shifts),
          worst: [...shifts].filter((shift) => !shift.hadRecentInput).sort((a, b) => b.value - a.value).slice(0, 5),
        };

        await page.evaluate(loadEveryPicture);
        await page.waitForFunction(picturesSettled, null, { timeout: 10_000 });
        const collections = (await page.evaluate(collectArt)).map((collection) => ({ ...collection, ...judgeCollection(collection) }));
        const failures = collections.flatMap((collection) => collection.failures.map((failure) => ({
          container: collection.container, mix: collection.mix, code: failure.code, detail: detail(failure, collection.images),
        })));

        write('rows', `${conditions.id}--${target.id}--${viewport.width}.json`, {
          commit: COMMIT, dirty: DIRTY, set: conditions.id, page: target.id, pageName: target.name, url: target.url,
          width: viewport.width, height: viewport.height,
          // What the run asked for, then what the page was given and drew. They must agree.
          planned: { signedIn: conditions.signedIn, firstUseCard: conditions.firstUseCard, playing: conditions.playing },
          signedIn: delivered.signedIn, firstUseCard: seen.firstUseCard,
          // A page with no place for it (History on a phone) still received the screen's report.
          playing: seen.playingShown || delivered.playingFrame, playingShown: seen.playingShown,
          connectionLost: delivered.socketClosed, lostTouch: seen.lostTouch,
          layoutShift, art: { collections, failures }, shots, unanswered: [...unanswered].sort(),
        });
      });
    }
  }
}

for (const conditions of CONDITION_SETS.filter((set) => set.sweep)) {
  test(`${conditions.id} · top bar · ${SWEEP.from} to ${SWEEP.to}`, async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: SWEEP.from, height: 900 });
    const { delivered } = await serveHousehold(page, new URL(baseURL).origin, conditions);
    await page.goto('/media');
    await expect(page.getByTestId('home-view')).toBeVisible();
    await expect(page.getByTestId('media-dock')).toBeVisible();
    // The bar's own reads (search scopes, the screens) have to be in before it is measured.
    await page.waitForTimeout(1500);
    const failures = [];
    let widths = 0;
    for (let width = SWEEP.from; width >= SWEEP.to; width -= SWEEP.step) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const pairs = await page.evaluate(measureTopBar);
      widths += 1;
      if (!pairs) { failures.push({ width, parent: '(page)', ...judgeOverflow({ parent: null, children: [] }).failures[0] }); continue; }
      for (const pair of pairs) {
        for (const failure of judgeOverflow(pair).failures) failures.push({ width, parent: pair.name, ...failure });
      }
      if (failures.some((failure) => failure.width === width)) {
        await page.screenshot({ path: path.join(OUT, 'screenshots', conditions.id, `top-bar-${width}.png`), clip: { x: 0, y: 0, width, height: 120 } });
      }
    }
    write('sweeps', `${conditions.id}.json`, { commit: COMMIT, dirty: DIRTY, set: conditions.id, planned: { signedIn: conditions.signedIn }, signedIn: delivered.signedIn, ...SWEEP, widths, failures });
  });
}
