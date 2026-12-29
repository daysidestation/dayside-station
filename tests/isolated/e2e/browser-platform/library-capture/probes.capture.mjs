// The art probe, checked in a real page before anything is measured with it.
// A broken probe would pass every collection it failed to find, so the capture
// runs this first and does not measure if it fails.
import { expect, test } from '@playwright/test';
import { judgeCollection } from './judgements.mjs';
import { collectArt } from './pageProbes.mjs';

const svg = (width, height) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#345"/></svg>`)}`;
const WIDE = svg(640, 360);
const POSTER = svg(400, 600);
const box = 'display:block;width:90px;height:90px;';
const front = (src, fit = 'fill') => `<img src="${src}" style="${box}object-fit:${fit}">`;
const backdrop = (src) => `<img data-art-backdrop src="${src}" style="${box}object-fit:cover;position:absolute">`;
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
  expect(list).toMatchObject({ container: 'sample-list', mix: 'undeclared', judged: 2, backdrops: 0 });
  expect(codes(list)).toEqual(['distorted-undeclared', 'distorted-undeclared']);
});

test('probe · a backdrop in each tile does not split the list or hide the stretch', async ({ page: browserPage }) => {
  const [list, ...rest] = await collect(browserPage, page(tile(backdrop(WIDE), front(WIDE)) + tile(backdrop(POSTER), front(POSTER))));
  expect(rest).toEqual([]);
  expect(list).toMatchObject({ container: 'sample-list', judged: 2, backdrops: 2 });
  expect(codes(list)).toEqual(['distorted-undeclared', 'distorted-undeclared']);
});

test('probe · framed pictures over backdrops pass in a list that declares mixed', async ({ page: browserPage }) => {
  const html = page(tile(backdrop(WIDE), front(WIDE, 'contain')) + tile(backdrop(POSTER), front(POSTER, 'contain')), 'data-art-mix="mixed"');
  const [list] = await collect(browserPage, html);
  expect(list).toMatchObject({ mix: 'mixed', ok: true, judged: 2, backdrops: 2, naturalShapes: 2, boxShapes: 1 });
});

test('probe · a backdrop with no picture in front of it fails', async ({ page: browserPage }) => {
  const html = page(tile(backdrop(WIDE), front(WIDE, 'contain')) + tile(backdrop(POSTER)) + tile(front(POSTER, 'contain')), 'data-art-mix="mixed"');
  const [list] = await collect(browserPage, html);
  expect(codes(list)).toEqual(['backdrop-without-picture']);
  // Two backdrops behind one picture: only one of them is its backdrop.
  const doubled = page(tile(backdrop(WIDE), backdrop(WIDE), front(WIDE, 'contain')) + tile(front(POSTER, 'contain')), 'data-art-mix="mixed"');
  expect(codes((await collect(browserPage, doubled))[0])).toEqual(['backdrop-without-picture']);
});

test('probe · backdrops alone, in a list that declares nothing, are still found and failed', async ({ page: browserPage }) => {
  const collections = await collect(browserPage, page(tile(backdrop(WIDE)) + tile(backdrop(POSTER))));
  expect(collections.flatMap(codes)).toEqual(['backdrop-without-picture', 'backdrop-without-picture']);
});
