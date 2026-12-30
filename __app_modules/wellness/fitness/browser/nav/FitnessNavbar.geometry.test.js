/** @vitest-environment node */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const sass = require('sass');
let browser;
let css;

const page = async (items, riders) => {
  const p = await browser.newPage({ viewport: { width: 1371, height: 771 } });
  await p.setContent(`<style>*{box-sizing:border-box}html,body{margin:0;height:100%}${css}</style>
    <div class="fitness-navbar"><nav class="navbar-nav">${'<button class="nav-item"><div class="nav-icon"><svg></svg></div><span class="nav-label">Name</span></button>'.repeat(items)}</nav>
    <div class="sidebar-footer"><div class="device-container">${'<div class="device-card active"></div>'.repeat(riders)}</div></div></div>`);
  const out = await p.evaluate(() => {
    const box = s => document.querySelector(s).getBoundingClientRect();
    const cards = [...document.querySelectorAll('.device-card')].map(e => e.getBoundingClientRect());
    return { nav: box('.navbar-nav').bottom, first: cards[0].top, last: cards.at(-1).bottom,
      item: box('.nav-item').height, wide: document.querySelector('.navbar-nav').scrollWidth - document.querySelector('.navbar-nav').clientWidth };
  });
  await p.close();
  return out;
};

describe('the rail keeps the rider avatars in place', () => {
  beforeAll(async () => {
    css = ['FitnessNavbar.scss', 'SidebarFooter.scss'].map(f => sass.compile(join(here, f)).css).join('\n');
    browser = await require('playwright').chromium.launch();
  }, 60_000);
  afterAll(() => browser?.close());

  it.each([[6, 1], [17, 1], [17, 4], [40, 2]])('%i menu items and %i riders', async (items, riders) => {
    const r = await page(items, riders);
    const short = await page(1, riders);
    expect(r.first).toBe(short.first);
    expect(r.last).toBeLessThanOrEqual(771);
    expect(r.nav).toBeLessThanOrEqual(r.first);
    expect(r.item).toBeGreaterThanOrEqual(32);
  });
});
