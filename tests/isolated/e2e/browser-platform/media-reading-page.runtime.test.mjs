// The page of something to read: its button keeps its words, its cover is sharp and in its own proportions, and what
// is known of it is on the page.
import { expect, test } from '@playwright/test';
import { LONG_DEVICE_NAME, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block', deviceScaleFactor: 2 });

const SMALL = '/api/v1/proxy/komga/api/v1/books/b69/thumbnail';
const page1 = (width) => `/api/v1/proxy/komga/page/b69/1?w=${width}`;
const ISSUE = {
  id: 'komga:b69', contentId: 'komga:b69', source: 'komga', type: 'issue', title: 'October 2026', format: 'readable_paged', mediaType: 'document',
  capabilities: ['displayable', 'readable'], thumbnail: SMALL,
  art: { url: SMALL, shape: 'tall', sizes: [800, 1200].map((width) => ({ width, url: page1(width) })) },
  terms: { kind: 'unknown', unit: 'issue', units: 'issues', collection: 'series', parent: 'series', ordinal: 'Issue 69', roles: {} },
  relations: { credits: [], tree: [{ role: 'parent', kind: 'series', id: 'komga:series:s1', title: 'Sample Monthly' }] },
  metadata: { type: 'issue', releaseDate: '2026-10-01', pageCount: 52, contentFormat: 'readable_paged' },
};
const picture = (width) => ({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${Math.round(width * 1.3)}"><rect width="100%" height="100%" fill="#3b5b7a"/></svg>` });

async function open(page, baseURL, width, { longNames = false, place = null, cover = null, small = null } = {}) {
  await page.setViewportSize({ width, height: 860 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, longNames });
  await page.route('**/api/v1/info/komga/b69', (route) => route.fulfill({ json: ISSUE }));
  await page.route('**/api/v1/siblings/komga/b69', (route) => route.fulfill({ json: {
    items: [66, 67, 68, 69].map((n) => ({ id: `komga:b${n}`, title: `Issue ${n}`, type: 'issue', thumbnail: SMALL })), referenceIndex: 3, pagination: { total: 69 },
  } }));
  await page.route('**/api/v1/proxy/komga/**', async (route) => {
    const wide = Number(new URL(route.request().url()).searchParams.get('w'));
    await (wide ? cover : small);
    await route.fulfill(picture(wide || 231)).catch(() => { /* the page has gone */ });
  });
  if (place) await page.route('**/api/v1/media/household/carry-on**', (route) => route.fulfill({ json: { degraded: false, nowOn: [], items: [{ contentId: 'komga:b69', title: 'October 2026', type: 'issue', playhead: place, duration: 52, finished: false }] } }));
  await page.goto('/library/item/komga:b69');
  await expect(page.getByTestId('detail-read')).toBeVisible();
}

const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const button = (page) => page.getByTestId('detail-read').evaluate((el) => {
  const label = el.querySelector('.ds-main-action__label');
  const icon = el.querySelector('.ds-main-action__face svg').getBoundingClientRect();
  const words = label.getBoundingClientRect();
  const row = el.closest('.ds-action-row').getBoundingClientRect();
  const whole = el.closest('.ds-main-action').getBoundingClientRect();
  return {
    said: label.textContent, cut: label.scrollWidth - label.clientWidth, icon: Math.round(icon.width), gap: Math.round(words.left - icon.right),
    inside: words.right <= el.getBoundingClientRect().right, free: Math.round(row.width - whole.width),
  };
});

for (const width of [360, 768, 1024, 1440]) {
  test(`its button says all its words at ${width}px`, async ({ page, baseURL }) => {
    for (const [conditions, said] of [[{}, 'Read'], [{ place: 12 }, 'Continue reading']]) {
      await open(page, baseURL, width, conditions);
      await expect(page.getByTestId('detail-read')).toHaveAccessibleName(said);
      expect(await button(page)).toMatchObject({ said, cut: 0, icon: 18, gap: 8, inside: true, ...(width === 360 ? { free: 0 } : {}) });
      expect(await sideways(page)).toBe(0);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });

  test(`a device with a long name gives up the end of its name only, and only on a full line, at ${width}px`, async ({ page, baseURL }) => {
    await open(page, baseURL, width, { longNames: true });
    await expect(page.getByTestId('detail-read')).toHaveAccessibleName(`Read on ${LONG_DEVICE_NAME}`);
    const seen = await button(page);
    expect(seen).toMatchObject({ icon: 18, gap: 8, inside: true });
    if (seen.cut > 0) expect(seen.free).toBe(0);
    if (width >= 1440) expect(seen.cut).toBe(0);
    expect(await sideways(page)).toBe(0);
    await page.getByRole('button', { name: 'Other ways to read' }).click();
    await expect(page.getByRole('menuitem', { name: 'Read here' })).toBeVisible();
  });

  test(`its cover is there at once, then sharp, whole and in its own proportions, and nothing moves, at ${width}px`, async ({ page, baseURL }) => {
    const [small, large] = [Promise.withResolvers(), Promise.withResolvers()];
    await open(page, baseURL, width, { small: small.promise, cover: large.promise });
    const box = page.locator('.own-cover');
    const rows = page.getByTestId('detail-contents');
    await expect(rows).toBeVisible();
    const places = async () => [await box.boundingBox(), await rows.boundingBox()];
    const before = await places();
    await expect(box.locator('.art-frame__sign')).toBeVisible();
    small.resolve();
    const [first, sharp] = [box.locator('img:not([srcset])'), box.locator('img[srcset]')];
    await expect(first).toBeVisible();
    await expect(sharp).toBeHidden();
    await expect(box.locator('.art-frame__sign')).toHaveCount(0);
    expect(await places()).toEqual(before);
    const stood = await first.boundingBox();
    large.resolve();
    await expect(sharp).toBeVisible();
    expect(await sharp.boundingBox()).toEqual(stood);
    expect(await places()).toEqual(before);
    const drawn = await sharp.evaluate((img) => ({ width: img.clientWidth, height: img.clientHeight, pixels: Number(new URL(img.currentSrc).searchParams.get('w')), fill: getComputedStyle(img.parentElement).backgroundColor }));
    expect(drawn.width / drawn.height).toBeCloseTo(1 / 1.3, 1);
    expect(drawn.width).toBe(Math.round(before[0].width));
    expect(drawn.pixels).toBeGreaterThanOrEqual(drawn.width * 2);
    expect(drawn.fill).toBe('rgba(0, 0, 0, 0)');
  });
}

test('it says its series, its number, its month and its pages, and lists the issues beside it', async ({ page, baseURL }) => {
  await open(page, baseURL, 1440, { place: 12 });
  await expect(page.getByTestId('detail-place')).toHaveText('Sample Monthly · Issue 69');
  await expect(page.getByTestId('detail-progress')).toHaveText('Page 12 of 52');
  await expect(page.getByTestId('detail-fact-published')).toHaveText('Oct 2026');
  await expect(page.getByTestId('detail-fact-pages')).toHaveText('52');
  const others = page.getByRole('region', { name: 'Other issues of Sample Monthly' });
  await expect(others.getByRole('listitem')).toHaveText([/Issue 66/, /Issue 67/, /Issue 68/]);
  await expect(others.getByRole('button', { name: 'See all 69' })).toBeVisible();
});
