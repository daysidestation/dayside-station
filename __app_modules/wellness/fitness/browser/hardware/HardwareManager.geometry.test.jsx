// The real screen, laid out by a real browser at the size of a 1080p TV at 1.4 scale.
import React from 'react';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import HardwareManager, { HardwareContext } from './HardwareManager.jsx';
import { station } from './testStation.js';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const shots = process.env.HARDWARE_SHOTS;
let browser;
let css;

beforeAll(async () => {
  css = `@font-face{font-family:'Roboto Condensed';font-weight:100 900;src:url(data:font/woff2;base64,${
    readFileSync(resolve(here, '../../../../../frontend/public/fonts/ui/roboto-condensed-normal-latin.woff2')).toString('base64')})}`
    + require('sass').compile(join(here, 'HardwareManager.scss')).css;
  browser = await require('playwright').chromium.launch();
}, 60_000);
afterAll(() => browser?.close(), 60_000); // slow on a busy machine, like the start
afterEach(cleanup);

async function draw(name, options, extra, size = { width: 1371, height: 771 }, change) {
  const report = { snapshot: station(options), age: 0, at: Date.parse('2026-12-29T21:24:00Z'), stale: false, ...extra };
  change?.(report.snapshot);
  render(<HardwareContext.Provider value={{ report, run: vi.fn(), request: vi.fn() }}><HardwareManager /></HardwareContext.Provider>);
  const html = document.querySelector('.hw-screen').outerHTML;
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1.4 });
  await page.setContent(`<html><body style="margin:0"><style>${css}</style>${html}</body></html>`);
  await page.evaluate(() => document.fonts.ready);
  const out = await page.evaluate(() => {
    const seen = [...document.querySelectorAll('.hw-screen button, .hw-screen h1, .hw-screen p')];
    const list = document.querySelector('.hw-list');
    const box = s => document.querySelector(s).getBoundingClientRect();
    return {
      wide: document.documentElement.scrollWidth, cut: list.scrollHeight - list.clientHeight,
      lowest: Math.max(...seen.map(e => e.getBoundingClientRect().bottom)),
      gap: box('.hw-hubs').top - box('.hw-act').bottom,
      right: Math.max(...[...document.querySelectorAll('.hw-screen h1, .hw-list small, .hw-list svg')].map(e => e.getBoundingClientRect().right)),
      small: [...document.querySelectorAll('.hw-screen button')].filter(b => b.getBoundingClientRect().height < 44).length,
      clipped: [...document.querySelectorAll('ol span')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent),
    };
  });
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
  await page.close();
  return out;
}

it.each([
  ['working', { fixed: true }], ['unplugged', {}], ['port-fault', { badPort: true }], ['old', {}, { stale: true }],
])('fits the TV with nothing cut off: %s', async (name, options, extra) => {
  const out = await draw(name, options, extra);
  expect(out).toMatchObject({ wide: 1371, small: 0, clipped: [] });
  expect(out.cut).toBeLessThanOrEqual(0);
  expect(out.lowest).toBeLessThanOrEqual(771);
  expect(out.gap).toBeGreaterThan(0);
});

it('keeps the longest name a household can save inside the screen', async () => {
  const out = await draw('long-name', {}, {}, undefined, snapshot => { snapshot.slots[1].label = 'W'.repeat(64); });
  expect(out.wide).toBe(1371);
  expect(out.right).toBeLessThanOrEqual(1371);
});

it('has no sideways scroll on a phone', async () => {
  expect((await draw('phone', {}, {}, { width: 390, height: 844 })).wide).toBe(390);
});
