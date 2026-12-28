// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from '@playwright/test';
import { buildFrameFixture } from './frameFixture.mjs';

let browser, render;
beforeAll(async () => {
  render = await buildFrameFixture();
  browser = await chromium.launch();
}, 60000);
afterAll(async () => { await browser?.close(); }, 60000);

async function measure(width, preset, nav) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  try {
    await render(page, preset, nav);
    return await page.evaluate(async () => {
      await document.fonts.ready;
      const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
      return {
        logo: Math.round(rect('.ds-wordmark img')?.left),
        body: Math.round(rect('main > :first-child').left),
        right: Math.round(rect('header button').right),
        height: Math.round(rect('header').height),
      };
    });
  } finally {
    await page.close();
  }
}

it('shares the outer grid', async () => {
  expect(await measure(1920, 'standard', 'none')).toMatchObject({logo:280, body:280, right:1640, height:56})
  expect(await measure(1920, 'wide', 'sidebar')).toMatchObject({logo:160, body:384, right:1760})
  expect((await measure(1920, 'fluid', 'none')).logo).toBe(24)
  expect((await measure(320, 'standard', 'none')).logo).toBe(16)
}, 30000);
