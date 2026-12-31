// The art probe, checked in a real page before anything is measured with it.
// A broken probe would pass every collection it failed to find, so the capture
// runs this first and does not measure if it fails.
import { expect, test } from '@playwright/test';
import { judgeCollection, judgePhoneHeader, judgeRightEdges } from './judgements.mjs';
import { collectArt, countPictures, forceTopBarOverflow, measurePhoneHeader, measureRightEdges, measureTopBar, observeConditions, recordBrokenPictures, watchConditions } from './pageProbes.mjs';
import { judgeOverflow } from './judgements.mjs';

const svg = (width, height) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#345"/></svg>`)}`;
const WIDE = svg(640, 360);
const POSTER = svg(400, 600);
const box = 'display:block;width:90px;height:90px;';
const front = (src, fit = 'fill') => `<img src="${src}" style="${box}object-fit:${fit}">`;
const tile = (...pictures) => `<li style="position:relative">${pictures.join('')}</li>`;
const page = (list, attributes = '') => `<div data-testid="sample-view"><ul data-testid="sample-list" ${attributes}>${list}</ul></div>`;

async function collect(browserPage, html) {
  await browserPage.setContent(html);
  await browserPage.waitForFunction(() => [...document.images].every((image) => image.complete && image.naturalWidth > 0));
  const collections = await browserPage.evaluate(collectArt);
  return collections.map((collection) => ({ ...collection, ...judgeCollection(collection) }));
}
const codes = (collection) => collection.failures.map((failure) => failure.code);

test('probe · an undeclared list of stretched pictures is one collection, and fails', async ({ page: browserPage }) => {
  const [list, ...rest] = await collect(browserPage, page(tile(front(WIDE)) + tile(front(POSTER))));
  expect(rest).toEqual([]);
  expect(list).toMatchObject({ container: 'sample-list', mix: 'undeclared', judged: 2 });
  expect(codes(list)).toEqual(['stretched', 'stretched']);
});

test('probe · pictures of two shapes that fill equal boxes pass; with bands they fail', async ({ page: browserPage }) => {
  const [filled] = await collect(browserPage, page(tile(front(WIDE, 'cover')) + tile(front(POSTER, 'cover')), 'data-art-mix="mixed"'));
  expect(filled).toMatchObject({ mix: 'mixed', ok: true, judged: 2, naturalShapes: 2, boxShapes: 1 });
  const [banded] = await collect(browserPage, page(tile(front(WIDE, 'contain')) + tile(front(POSTER, 'contain')), 'data-art-mix="mixed"'));
  expect(codes(banded)).toEqual(['box-not-filled', 'box-not-filled']);
});

test('probe · a cover that fails to load is found, in a list and after the page swapped it away', async ({ page: browserPage }) => {
  await browserPage.setContent(page(''));
  await browserPage.evaluate(recordBrokenPictures);
  // The address answers nothing: the picture is asked for and fails.
  await browserPage.route('**/missing-*.svg', (route) => route.abort());
  await browserPage.evaluate(({ good, markup }) => {
    document.querySelector('ul').innerHTML = markup.replaceAll('GOOD', good);
  }, { good: POSTER, markup: ['GOOD', 'GOOD', 'http://capture.invalid/missing-one.svg'].map((src, index) => `<li><img ${index === 2 ? 'id="gone"' : ''} src="${src}" style="display:block;width:80px;height:120px"></li>`).join('') });
  await browserPage.waitForFunction(() => [...document.images].every((image) => image.complete));
  const [list] = (await browserPage.evaluate(collectArt)).map((collection) => ({ ...collection, ...judgeCollection(collection) }));
  expect(codes(list)).toEqual(['picture-not-loaded']);
  expect(await browserPage.evaluate(countPictures)).toEqual({ broken: ['/missing-one.svg'], covers: 2 });
  // A page that takes its failed picture out again has still asked for it and failed.
  await browserPage.evaluate(() => document.getElementById('gone').remove());
  expect(await browserPage.evaluate(countPictures)).toEqual({ broken: ['/missing-one.svg'], covers: 2 });
});

test('probe · a bar child pushed past the bar is measured as past it', async ({ page: browserPage }) => {
  await browserPage.setViewportSize({ width: 800, height: 400 });
  await browserPage.setContent('<div data-testid="media-dock" style="display:flex;width:600px"><span data-testid="first" style="width:100px">a</span><span data-testid="last" style="width:100px">b</span></div>');
  const failing = async () => (await browserPage.evaluate(measureTopBar)).flatMap((pair) => judgeOverflow(pair).failures.map((failure) => failure.name));
  expect(await failing()).toEqual([]);
  expect(await browserPage.evaluate(forceTopBarOverflow)).toBe('last');
  expect(await failing()).toContain('last');
});

test('probe · text cut with an ellipsis is inside its box, and the box itself is still judged', async ({ page: browserPage }) => {
  await browserPage.setViewportSize({ width: 800, height: 400 });
  const cut = (width) => `<div data-testid="media-dock" style="display:flex;width:200px"><span data-testid="name" style="display:block;flex:none;width:${width}px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>a name far longer than the box that holds it</b></span></div>`;
  const failing = async () => (await browserPage.evaluate(measureTopBar)).flatMap((pair) => judgeOverflow(pair).failures.map((failure) => failure.name));
  await browserPage.setContent(cut(100));
  expect(await failing()).toEqual([]);
  await browserPage.setContent(cut(300));
  expect(await failing()).toEqual(['name']);
});

test('probe · a phone header that wraps is measured as two rows', async ({ page: browserPage }) => {
  await browserPage.setViewportSize({ width: 360, height: 400 });
  const control = (name, width) => `<span data-testid="${name}" style="width:${width}px;height:44px">x</span>`;
  await browserPage.setContent(`<body style="margin:0"><div data-testid="media-dock" style="display:flex;flex-wrap:wrap;box-sizing:border-box;padding:6px 16px">${control('brand', 140)}${control('where', 120)}${control('gear', 44)}<i style="display:none">y</i></div>`);
  const judged = async () => judgePhoneHeader(await browserPage.evaluate(measurePhoneHeader));
  expect(await judged()).toEqual({ ok: true, height: 56, failures: [] });
  await browserPage.evaluate(() => { document.querySelector('[data-testid="where"]').style.width = '260px'; });
  expect((await judged()).failures.map((failure) => failure.code)).toContain('second-row');
});

test('probe · a button or label past its box or the window is found; one cut with an ellipsis is not', async ({ page: browserPage }) => {
  await browserPage.setViewportSize({ width: 360, height: 400 });
  const past = async (html) => {
    await browserPage.setContent(`<body style="margin:0;font:16px monospace">${html}</body>`);
    return judgeRightEdges(await browserPage.evaluate(measureRightEdges)).failures.map((failure) => `${failure.name} > ${failure.within}`);
  };
  const words = 'Play on a device with a very long name';
  const tile = (inside, style = '') => `<div data-testid="tile" style="width:200px;${style}">${inside}</div>`;
  const button = (style, inside = words) => `<button data-testid="play" style="white-space:nowrap;padding:0;border:0;font:inherit;${style}">${inside}</button>`;
  expect(await past(tile(button('')))).toEqual(['play > tile', `"${words}" in play > tile`]);
  expect(await past(tile(button(''), 'overflow:hidden'))).toHaveLength(2);
  expect(await past(button('position:absolute;left:100px'))).toContain('play > (window)');
  // The button fits and its words run out of it, or are cut with nothing to say so.
  expect(await past(tile(button('width:200px;overflow:hidden')))).toEqual([`"${words}" in play > play`]);
  expect(await past(tile(button('width:200px;overflow:hidden;text-overflow:ellipsis')))).toEqual([]);
  // A box that cuts its words is itself held to the edge.
  expect(await past(tile(`<p style="width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${words}</p>`))).toEqual([`"${words}" in p in tile > tile`]);
  // A row that scrolls sideways, and a button set into the gutter.
  expect(await past(`<p>Beside it</p>${tile(button(''), 'overflow-x:auto')}`)).toEqual([]);
  expect(await past(tile('<div style="display:flex;justify-content:flex-end"><button data-testid="more" style="margin-right:-8px;padding:0;border:0">More</button></div>'))).toEqual([]);
});

test('probe · a screen in use for something that does not play is not taken for one that plays', async ({ page }) => {
  await page.addInitScript(watchConditions);
  const open = async (card) => {
    await page.route('**/probe-page', (route) => route.fulfill({ contentType: 'text/html', body: `<body><ul class="fleet-now"><li>${card}</li></ul></body>` }));
    await page.goto('/probe-page');
    return (await page.evaluate(observeConditions)).playing;
  };
  expect(await open('Fractions')).toBe(false);
  expect(await open('The Paper Kite <button data-testid="fleet-pause-den-tv">Pause</button>')).toBe(true);
});
