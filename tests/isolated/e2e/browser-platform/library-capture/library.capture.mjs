// The Library capture: loads each page of the sample household under each set
// of conditions and writes what it measured. It never fails on a measurement.
// A failure here means the harness could not measure; `run.mjs` judges the
// numbers and reports the two apart.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { judgeCollection, judgeOverflow, judgePhoneHeader, judgeRightEdges, layoutShiftScore, overflowGrew } from './judgements.mjs';
import {
  collectArt, countPictures, forceTopBarOverflow, loadEveryPicture, filtersInTopBar, measurePhoneHeader, measureRightEdges, measureTopBar, observeConditions, picturesSettled,
  recordBrokenPictures, recordLayoutShifts, watchConditions,
} from './pageProbes.mjs';
import { CONDITION_SETS, PHONE_BELOW, SCREENSHOT_MARKS_MS, STEERED_AT, SWEEP, VIEWPORTS, pagesFor } from './plan.mjs';
import { CASES, LONG_DEVICE_NAME, serveHousehold } from './worstCaseHousehold.fixture.mjs';
import { createLiveHouse } from './liveHouse.fixture.mjs';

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
  if (failure.code === 'picture-not-loaded') return `${images[failure.image].src}: did not load`;
  if (failure.code === 'backdrop-without-picture') return `${images[failure.image].src}: marked as a backdrop with no picture in front of it`;
  if (failure.code !== 'distorted-undeclared') return failure.code === 'boxes-differ-undeclared' ? `${failure.boxShapes} box shapes` : `${failure.naturalShapes} natural shapes`;
  const image = images[failure.image];
  const share = failure.cropped > 0 ? `cropped ${Math.round(failure.cropped * 100)}%` : `stretched ${Math.round(failure.stretched * 100)}%`;
  return `${image.src} ${image.naturalWidth}x${image.naturalHeight} drawn ${image.boxWidth}x${image.boxHeight} (${image.fit}): ${share}`;
};

/** A house with a film on, which other people change at the planned times. */
function steeredHouse() {
  const house = createLiveHouse({ 'den-tv': { state: 'playing', items: [CASES[0], CASES[3]], position: 600 }, kitchen: {} });
  const begin = () => STEERED_AT.map(([at, id, action]) => setTimeout(() => (action === 'start'
    ? house.answer('POST', `device/${id}/session/queue/play-now`, null, { commandId: `other-${at}`, ...CASES[3] })
    : house.answer('POST', `device/${id}/session/transport`, null, { commandId: `other-${at}`, action })), at));
  return { house, begin };
}

for (const conditions of CONDITION_SETS) {
  for (const target of pagesFor(conditions)) {
    for (const viewport of VIEWPORTS) {
      test(`${conditions.id} · ${target.name} · ${viewport.width}`, async ({ page, baseURL }) => {
        test.setTimeout(60_000);
        await page.setViewportSize(viewport);
        const steered = conditions.steered ? steeredHouse() : null;
        const { unanswered, delivered } = await serveHousehold(page, new URL(baseURL).origin, steered ? { ...conditions, playing: false, house: steered.house } : conditions);
        await page.addInitScript(recordLayoutShifts);
        await page.addInitScript(watchConditions);
        await page.addInitScript(recordBrokenPictures);

        await page.goto(target.url, { waitUntil: 'commit' });
        const others = steered?.begin() ?? [];
        const shots = [];
        for (const mark of SCREENSHOT_MARKS_MS) {
          const now = await page.evaluate(() => performance.now());
          if (mark > now) await page.waitForTimeout(mark - now);
          const file = path.join('screenshots', conditions.id, `${target.id}-${viewport.width}-${String(mark).padStart(5, '0')}ms.png`);
          const takenAt = Math.round(await page.evaluate(() => performance.now()));
          await page.screenshot({ path: path.join(OUT, file) });
          shots.push({ at: mark, takenAt, file });
        }
        others.forEach(clearTimeout);
        const seen = await page.evaluate(observeConditions);
        // The page must have drawn its own content, or nothing above measured it:
        // the view's wrapper is there for a loading state and an error as well.
        const view = page.getByTestId(target.ready);
        await expect(view).toBeVisible();
        const must = conditions.playing && viewport.width < PHONE_BELOW && target.onPhoneWhilePlaying ? target.onPhoneWhilePlaying : target;
        for (const text of must.shows) await expect(view, `${target.name} must show "${text}"`).toContainText(text);

        // Only a phone's header is held to one row; the control it must hold is named, so the long name was there to be cut.
        const header = viewport.width < PHONE_BELOW ? judgePhoneHeader(await page.evaluate(measurePhoneHeader)) : null;
        if (conditions.longNames) await expect(page.getByTestId('search-destination-chip')).toHaveAccessibleName(new RegExp(LONG_DEVICE_NAME));
        // The long names are the ones that push a button past its edge.
        const edgesAtRest = conditions.longNames ? await page.evaluate(measureRightEdges) : null;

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
        // A picture that failed anywhere on the page, in a collection or alone, or swapped for a placeholder since.
        const pictures = await page.evaluate(countPictures);
        const inCollections = new Set(collections.flatMap((collection) => collection.failures
          .filter((failure) => failure.code === 'picture-not-loaded').map((failure) => collection.images[failure.image].src)));
        for (const src of pictures.broken.filter((broken) => !inCollections.has(broken))) {
          failures.push({ container: '(page)', mix: null, code: 'picture-not-loaded', detail: `${src}: did not load` });
        }
        expect(pictures.covers, `${target.name} must load at least ${must.covers} cover pictures`).toBeGreaterThanOrEqual(must.covers);

        // Last, since it changes the page: the list of devices, with a long title playing on one of them.
        let edges = null;
        if (edgesAtRest) {
          await page.getByTestId('search-destination-chip').click();
          await expect(page.getByTestId('dest-list-status-den-tv')).toContainText('will be replaced');
          edges = judgeRightEdges([...edgesAtRest, ...await page.evaluate(measureRightEdges)]);
        }

        write('rows', `${conditions.id}--${target.id}--${viewport.width}.json`, {
          commit: COMMIT, dirty: DIRTY, set: conditions.id, answerOrder: conditions.answerOrder ?? 'planned', page: target.id, pageName: target.name, url: target.url,
          width: viewport.width, height: viewport.height,
          // What the run asked for, then what the page was given and drew. They must agree.
          // The question for a name waits until Today has been drawn, so a page opened by its address does not show it.
          planned: { signedIn: conditions.signedIn, firstUseCard: conditions.firstUseCard && target.id === 'today', playing: conditions.playing },
          signedIn: delivered.signedIn, firstUseCard: seen.firstUseCard,
          playing: seen.playing,
          connectionLost: delivered.socketClosed, lostTouch: seen.lostTouch,
          header, edges, layoutShift, art: { collections, failures, covers: pictures.covers }, shots, unanswered: [...unanswered].sort(),
        });
        steered?.house.close();
      });
    }
  }
}

const BAR_READS = ['media/config', 'media/screens', 'device/config'];
const settled = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

for (const conditions of CONDITION_SETS.filter((set) => set.sweep)) {
  test(`${conditions.id} · top bar · ${SWEEP.from} to ${SWEEP.to}`, async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: SWEEP.from, height: 900 });
    const { unanswered, delivered } = await serveHousehold(page, new URL(baseURL).origin, conditions);
    await page.goto('/library');
    await expect(page.getByTestId('home-view')).toBeVisible();
    // The bar is measured once its own reads are in: the search filters and the screens.
    await expect.poll(() => BAR_READS.every((read) => delivered.answered.has(read)), { timeout: 20_000 }).toBe(true);
    await settled(page);
    if (conditions.playing) await expect(page.getByTestId('house-indicator')).toBeVisible();
    const failures = [];
    let widths = 0;
    for (let width = SWEEP.from; width >= SWEEP.to; width -= SWEEP.step) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const pairs = await page.evaluate(measureTopBar);
      widths += 1;
      if (!pairs) { failures.push({ width, parent: '(page)', ...judgeOverflow({ parent: null, children: [] }).failures[0] }); continue; }
      // At rest the bar holds no search filters: they read as page links there.
      for (const name of await page.evaluate(filtersInTopBar)) failures.push({ width, parent: 'media-dock', name, by: 0 });
      for (const pair of pairs) {
        for (const failure of judgeOverflow(pair).failures) failures.push({ width, parent: pair.name, ...failure });
      }
      if (failures.some((failure) => failure.width === width)) {
        await page.screenshot({ path: path.join(OUT, 'screenshots', conditions.id, `top-bar-${width}.png`), clip: { x: 0, y: 0, width, height: 120 } });
      }
    }
    write('sweeps', `${conditions.id}.json`, { commit: COMMIT, dirty: DIRTY, set: conditions.id, planned: { signedIn: conditions.signedIn }, signedIn: delivered.signedIn, ...SWEEP, widths, failures, unanswered: [...unanswered].sort() });
  });
}

// ── Controls: loads that must fail ───────────────────────────────────────────
// Each writes whether it tripped. One that did not means a check above can no
// longer fail, and `run.mjs` reports the whole run as broken.
const CONTROL_CONDITIONS = { signedIn: true, firstUseCard: false, playing: false };

test('control · socket-closed · the warning is seen when the house goes away', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { delivered } = await serveHousehold(page, new URL(baseURL).origin, { ...CONTROL_CONDITIONS, dropSocket: true });
  await page.addInitScript(watchConditions);
  await page.goto('/library/devices');
  await expect(page.getByTestId('fleet-view')).toBeVisible();
  await expect.poll(() => delivered.socketClosed, { timeout: 20_000 }).toBe(true);
  // Not an assertion: a control that stays quiet is recorded, and judged with the rest.
  const deadline = Date.now() + 10_000;
  // Only a warning that came up after the close counts: one drawn earlier says nothing about the close.
  const sinceClose = (lostTouch) => (lostTouch.showing && lostTouch.showingSince >= delivered.socketClosedAt ? Math.round(lostTouch.showingSince - delivered.socketClosedAt) : null);
  let seen = await page.evaluate(observeConditions);
  while (sinceClose(seen.lostTouch) === null && Date.now() < deadline) {
    await page.waitForTimeout(250);
    seen = await page.evaluate(observeConditions);
  }
  const after = sinceClose(seen.lostTouch);
  write('controls', 'socket-closed.json', {
    id: 'socket-closed', tripped: after !== null,
    detail: after !== null ? `warning came up ${after} ms after the house went away`
      : seen.lostTouch.showing ? 'a warning was showing from before the house went away, so the close itself was not seen' : 'the house went away and no warning was seen',
  });
});

test('control · bar-overflow · a child pushed past the bar is measured as past it', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { delivered } = await serveHousehold(page, new URL(baseURL).origin, CONTROL_CONDITIONS);
  await page.goto('/library');
  await expect(page.getByTestId('home-view')).toBeVisible();
  await expect.poll(() => BAR_READS.every((read) => delivered.answered.has(read)), { timeout: 20_000 }).toBe(true);
  await settled(page);
  const overflowing = (pairs) => (pairs ?? []).flatMap((pair) => judgeOverflow(pair).failures.map((failure) => ({ parent: pair.name, ...failure })));
  const before = overflowing(await page.evaluate(measureTopBar));
  const pushed = await page.evaluate(forceTopBarOverflow);
  await settled(page);
  const after = overflowing(await page.evaluate(measureTopBar));
  // Judged on what the push added, so a bar that already overflows somewhere does not break the control.
  const grew = overflowGrew(before, after, pushed, 'media-dock');
  write('controls', 'bar-overflow.json', {
    id: 'bar-overflow', tripped: grew > 0,
    detail: grew > 0 ? `${pushed} measured ${grew} px further past the bar after the push` : `pushed ${pushed}; ${before.length} failures before, ${after.length} after, and it reached no further`,
  });
});
