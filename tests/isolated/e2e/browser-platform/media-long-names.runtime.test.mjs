// A device with a long name: the name is cut, never the button that holds it,
// and nothing reaches past the right edge of its box or the window.
import { expect, test } from '@playwright/test';
import { judgeRightEdges } from './library-capture/judgements.mjs';
import { measureRightEdges } from './library-capture/pageProbes.mjs';
import { answerFor, CASES, LONG_DEVICE_NAME, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const DETAIL = '/library/item/plex:101';
// The device with the long name reports: one that does not is said to, over its name.
const REPORTS = { 'hall-tablet': { state: 'idle' } };
// What the first screen plays when the names are long (`filmOn`).
const LONG_TITLE = /^Playing The Remarkably Long/;
const homePlay = (page) => page.getByTestId('home-tile-carry-on-plex:101-play');

async function open(page, baseURL, { width, largeText, longNames = true, spot = null }, url, ready) {
  await page.setViewportSize({ width, height: 780 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: longNames, longNames, states: REPORTS });
  if (spot) await page.route('**/api/v1/media/household/carry-on**', (route) => route.fulfill({ json: {
    degraded: false, nowOn: [], items: [{ contentId: 'plex:101', title: 'The Paper Kite', type: 'movie', duration: 5400, playhead: spot, percent: 40, finished: false, lastPlayed: new Date().toISOString(), deviceId: 'fleet:den-tv' }],
  } }));
  await page.route('**/api/v1/content/query/search/stream**', (route) => route.fulfill({
    contentType: 'text/event-stream',
    body: [{ event: 'results', source: 'plex', items: [{ id: 'plex:101', source: 'plex', title: 'The Paper Kite', itemType: 'leaf', metadata: { type: 'movie' } }], pending: [] }, { event: 'complete' }]
      .map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
  }));
  await page.goto(url);
  if (largeText) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await expect(page.getByTestId(ready)).toBeVisible();
}
const pastTheirEdge = async (page) => judgeRightEdges(await page.evaluate(measureRightEdges)).failures;
/** How much of the words' start is drawn: a cut must leave "Play on" whole. */
const shownWidth = (label) => label.evaluate((element) => {
  const words = document.createRange();
  words.setStart(element.firstChild, 0);
  words.setEnd(element.firstChild, element.textContent.indexOf(' on ') + 3);
  return { drawn: element.clientWidth, needed: words.getBoundingClientRect().width };
});

for (const [width, largeText] of [[360, false], [390, false], [360, true], [390, true], [770, false], [900, false], [1440, false]]) {
  test(`the list of devices at ${width}px${largeText ? ' with large text' : ''}: a long title is cut, what a play does is not, and every row can be reached`, async ({ page, baseURL }) => {
    await open(page, baseURL, { width, largeText }, '/library', 'home-view');
    await page.getByTestId('search-destination-chip').click();
    const list = page.getByTestId('dest-list');
    await list.getByTestId('dest-list-more').click();
    const status = list.getByTestId('dest-list-status-den-tv');
    await expect(status).toContainText(LONG_TITLE);
    expect(await pastTheirEdge(page)).toEqual([]);
    const outcome = status.getByText('will be replaced', { exact: true });
    expect(await outcome.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    await outcome.scrollIntoViewIfNeeded();
    await expect(outcome).toBeInViewport({ ratio: 1 });
    // The list ends inside the window, under its control, and scrolls to its last row.
    const box = await list.boundingBox();
    const control = await page.getByTestId('search-destination-chip').boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(control.y + control.height);
    expect(box.y + box.height).toBeLessThanOrEqual(780);
    const last = list.getByTestId('dest-list-row-local');
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
  });
}

for (const [width, largeText] of [[360, false], [390, false], [360, true], [390, true], [900, false]]) {
  const at = { width, largeText };
  const size = `${width}px${largeText ? ' with large text' : ''}`;

  test(`Home at ${size}: the play button is cut to its column, its menu beside it`, async ({ page, baseURL }) => {
    await open(page, baseURL, at, '/library', 'home-view');
    const play = homePlay(page);
    await expect(play).toContainText(LONG_DEVICE_NAME);
    await expect(play).toHaveAccessibleName(`Resume The Paper Kite on ${LONG_DEVICE_NAME}`);
    expect(await pastTheirEdge(page)).toEqual([]);
    const { drawn, needed } = await shownWidth(play.locator('.home-tile-play-words'));
    expect(drawn).toBeGreaterThan(needed);
    // Both at one moment: what is still arriving above them can move the two together.
    const [button, more] = await page.evaluate(() => ['play', 'more'].map((part) => document.querySelector(`[data-testid="home-tile-carry-on-plex:101-${part}"]`).getBoundingClientRect().toJSON()));
    expect(more.x).toBeGreaterThanOrEqual(button.x + button.width);
    expect(more.y + more.height / 2).toBeGreaterThan(button.y);
    expect(more.y + more.height / 2).toBeLessThan(button.y + button.height);
    expect(more.x + more.width).toBeLessThanOrEqual(width);
  });

  test(`an item at ${size}: its button, its menu and its list of devices stay inside`, async ({ page, baseURL }) => {
    await open(page, baseURL, at, DETAIL, 'detail-view');
    const play = page.getByTestId('detail-play-now');
    await expect(play).toContainText(LONG_DEVICE_NAME);
    const { drawn, needed } = await shownWidth(play.locator('.detail-play-words:not([aria-hidden] *)'));
    expect(drawn).toBeGreaterThan(needed);
    expect(await pastTheirEdge(page)).toEqual([]);
    await page.getByRole('button', { name: /^More/ }).first().click();
    await expect(page.getByRole('menu')).toBeVisible();
    expect(await pastTheirEdge(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Choose where to play/ }).click();
    await expect(page.getByTestId('detail-play-choose-list')).toBeVisible();
    expect(await pastTheirEdge(page)).toEqual([]);
  });

  for (const [spot, clock] of [[600, '10:00'], [4222, '1:10:22']]) {
    for (const longNames of [false, true]) {
      test(`an item at ${size} with ${clock} saved, to play ${longNames ? 'on a long-named device' : 'here'}: ${width < 768 ? 'the time is read out, not drawn' : 'the time is whole'}`, async ({ page, baseURL }) => {
        await open(page, baseURL, { ...at, longNames, spot }, DETAIL, 'detail-view');
        const play = page.getByTestId('detail-play-now');
        await expect(play).toHaveAccessibleName(`Resume ${longNames ? `on ${LONG_DEVICE_NAME}` : 'here'} · ${clock}`);
        if (width < 768) expect((await play.locator('.detail-play-time').boundingBox()).width).toBeLessThanOrEqual(1);
        // Polled: the label slides in as the button's loading sign goes.
        if (width >= 768) await expect.poll(() => play.evaluate((button) => {
          const time = button.querySelector('.detail-play-time');
          const digits = document.createRange();
          digits.selectNodeContents(time.lastChild);
          const box = digits.getBoundingClientRect();
          const past = [];
          for (let around = time; around !== button.parentElement; around = around.parentElement) {
            const edge = around.getBoundingClientRect();
            if (box.left < edge.left - 1 || box.right > edge.right + 1 || box.top < edge.top - 1 || box.bottom > edge.bottom + 1) past.push(around.className);
          }
          return past;
        })).toEqual([]);
        // Only a long device name is ever cut.
        const words = play.locator('.detail-play-words:not([aria-hidden] *)');
        if (!longNames) expect(await words.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
        expect(await pastTheirEdge(page)).toEqual([]);
      });
    }
  }

  if (width < 768) {
    test(`the phone's search at ${size} stays inside`, async ({ page, baseURL }) => {
      await open(page, baseURL, at, '/library', 'home-view');
      await page.getByTestId('app-tab-search').click();
      await page.getByTestId('search-mode-input').fill('kite');
      const results = page.getByTestId('search-mode-results');
      await expect(results).toContainText('The Paper Kite');
      expect(await pastTheirEdge(page)).toEqual([]);
      // The box has its row beside the close button; where it plays is a line under the filters.
      const box = await page.getByTestId('search-mode-input').boundingBox();
      const close = await page.getByTestId('search-mode-close').boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(width - close.x - close.width - 48);
      const search = page.getByTestId('search-mode');
      const chip = search.getByTestId('search-destination-chip');
      await expect(chip).toHaveAccessibleName(`Plays on ${LONG_DEVICE_NAME}. Change where things play`);
      const filters = await page.getByTestId('scope-chips').boundingBox();
      expect((await chip.boundingBox()).y).toBeGreaterThanOrEqual(filters.y + filters.height);
      // The results stay where they are when the destination changes, and the header follows it.
      const before = await results.boundingBox();
      await chip.click();
      // The devices that are on stand first; the others are under More.
      await page.getByTestId('dest-list-more').click();
      await page.getByTestId('dest-list-row-kitchen').click();
      await expect(chip).toHaveText('Plays on Kitchen · Not reporting');
      expect(await results.boundingBox()).toEqual(before);
      await page.getByTestId('search-mode-close').click();
      await expect(page.getByTestId('media-dock').getByTestId('search-destination-chip')).toHaveText('Plays on Kitchen · Not reporting');
    });
  }
}

// The first tile on an ordinary phone: Up next opens with one film in each shape of cover.
const NEAR_NAME = 'Living Room TV';
async function openLead(page, baseURL, { width, shape, away, resume }) {
  const conditions = { signedIn: true, playing: false, longNames: away, states: REPORTS };
  const { art, thumbnail } = CASES.find((entry) => entry.art?.shape === shape);
  const film = { contentId: 'plex:101', title: 'The Paper Kite', type: 'movie', duration: 5400, art, thumbnail,
    ...(resume ? { reason: 'unfinished', playhead: 600, percent: 11, finished: false } : { reason: 'next-episode' }) };
  const said = (path, change = (body) => body) => {
    const [, body] = answerFor(`/api/v1/${path}`, '', conditions);
    return page.route((url) => url.pathname === `/api/v1/${path}`, (route) => route.fulfill({ json: JSON.parse(JSON.stringify(change(body)).replaceAll(LONG_DEVICE_NAME, NEAR_NAME)) }));
  };
  await page.setViewportSize({ width, height: 780 });
  await serveHousehold(page, new URL(baseURL).origin, { ...conditions, firstUseCard: false });
  await said('media/screens');
  await said('device/config');
  await said('media/household/carry-on', (body) => ({ ...body, items: resume ? [{ ...film, lastPlayed: new Date().toISOString() }] : [] }));
  await said('media/suggestions', (body) => ({ ...body, rows: body.rows.map((row) => (row.id === 'carry-on' ? { ...row, items: [{ ...film, id: film.contentId, kind: 'item' }, ...row.items.slice(1)] } : row)) }));
  await page.goto('/library');
  await expect(page.getByTestId('home-tile-carry-on-plex:101')).toHaveAttribute('data-shape', shape);
}

/** The words of the button that can be seen, a line each, and whether any is drawn only in part. */
const wordsSeen = (button) => button.evaluate((element) => {
  const box = element.getBoundingClientRect();
  const lines = new Map();
  let cut = false;
  const walk = document.createTreeWalker(element.querySelector('.home-tile-play-words'), NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    for (const { 0: word, index } of node.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      const at = range.getBoundingClientRect();
      let [left, top, right, bottom] = [box.left, box.top, box.right, box.bottom];
      for (let around = node.parentElement; around !== element; around = around.parentElement) {
        if (getComputedStyle(around).overflow === 'visible') continue;
        const edge = around.getBoundingClientRect();
        [left, top, right, bottom] = [Math.max(left, edge.left), Math.max(top, edge.top), Math.min(right, edge.right), Math.min(bottom, edge.bottom)];
      }
      const wide = Math.min(right, at.right) - Math.max(left, at.left);
      const high = Math.min(bottom, at.bottom) - Math.max(top, at.top);
      if (wide <= 0 || high <= 2) continue; // left out whole
      if (wide < at.width - 1 || high < at.height - 4) cut = true;
      lines.set(Math.round(at.top), [...(lines.get(Math.round(at.top)) ?? []), word]);
    }
  }
  return { lines: [...lines.values()].map((words) => words.join(' ')), cut };
});

for (const width of [320, 360, 390]) {
  for (const shape of ['tall', 'landscape', 'square']) {
    for (const [words, away, resume] of [['Resume here', false, true], [`Resume on ${NEAR_NAME}`, true, true], ['Play here', false, false]]) {
      test(`Home at ${width}px, a ${shape} cover: "${words}" is never cut`, async ({ page, baseURL }) => {
        await openLead(page, baseURL, { width, shape, away, resume });
        const play = homePlay(page);
        const [verb, ...where] = words.split(' ');
        await expect(play).toHaveAccessibleName(`${verb} The Paper Kite ${where.join(' ')}`);
        await play.evaluate(() => document.fonts.ready);
        const { lines, cut } = await wordsSeen(play);
        if (process.env.LEAD_SHOTS) await page.screenshot({ path: `${process.env.LEAD_SHOTS}/lead-${width}-${shape}-${verb}-${away ? 'device' : 'here'}.png` });
        expect({ lines, cut }).toEqual({ lines: expect.any(Array), cut: false });
        if (away) {
          expect(lines.length).toBeLessThanOrEqual(2);
          expect(lines.join(' ')).toBe(words);
        } else {
          expect(lines).toHaveLength(1);
          expect([words, verb]).toContain(lines[0]);
        }
        expect(await pastTheirEdge(page)).toEqual([]);
        // While it starts, its sign turns in the words' place and nothing moves.
        const before = await play.boundingBox();
        await play.evaluate((button) => { button.dataset.busy = 'true'; });
        const after = await play.boundingBox();
        for (const side of ['x', 'y', 'width', 'height']) expect(after[side], side).toBeCloseTo(before[side], 0);
        const sign = await play.locator('.home-tile-play-sign > *').boundingBox();
        expect(sign.x + sign.width / 2).toBeCloseTo(after.x + after.width / 2, 0);
      });
    }
  }
}

// The longest name a device of an ordinary house has.
const USUAL_LONG_NAME = 'Upstairs Bedroom Speaker';
for (const width of [360, 412, 900]) {
  for (const [verb, spot] of [['Play', null], ['Resume', 4222]]) {
    for (const name of [USUAL_LONG_NAME, LONG_DEVICE_NAME]) {
      test(`${verb} at ${width}px on a device that does not report, "${name}": two lines at most, inside the button`, async ({ page, baseURL }) => {
        await page.setViewportSize({ width, height: 780 });
        await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, longNames: name });
        await page.route('**/api/v1/media/household/carry-on**', (route) => route.fulfill({ json: { degraded: false, nowOn: [], items: spot === null ? []
          : [{ contentId: 'plex:101', title: 'The Paper Kite', type: 'movie', duration: 5400, playhead: spot, percent: 78, finished: false, lastPlayed: new Date().toISOString(), deviceId: 'fleet:den-tv' }] } }));
        await page.goto(DETAIL);
        const play = page.getByTestId('detail-play-now');
        await expect(play).toHaveAccessibleName(new RegExp(`^${verb} on ${name}`));
        await expect(page.getByTestId('detail-play-now-note')).toBeVisible();
        await play.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        const seen = await play.evaluate((button) => {
          const box = button.getBoundingClientRect();
          const parts = [...button.querySelectorAll('.detail-play-words, .detail-play-note')].filter((el) => !el.closest('[aria-hidden]')).map((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return { lines: new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size, box: el.getBoundingClientRect() };
          });
          return {
            lines: parts.reduce((sum, part) => sum + part.lines, 0), height: box.height,
            above: Math.min(...parts.map((part) => part.box.top)) - box.top, below: box.bottom - Math.max(...parts.map((part) => part.box.bottom)),
            aside: Math.min(...parts.map((part) => box.right - part.box.right)),
          };
        });
        if (process.env.PLAY_SHOTS) await page.screenshot({ path: `${process.env.PLAY_SHOTS}/play-${verb}-${width}-${name === LONG_DEVICE_NAME ? 'very-long' : 'long'}.png` });
        expect(seen.lines).toBe(2);
        expect(seen.height).toBeCloseTo(44, 0);
        for (const side of ['above', 'below']) expect(seen[side], side).toBeGreaterThanOrEqual(4);
        expect(seen.aside).toBeGreaterThanOrEqual(4);
        expect(await pastTheirEdge(page)).toEqual([]);
      });
    }
  }
}
