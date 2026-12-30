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
        rail: Math.round(rect('nav[aria-label=Primary]')?.left),
        logo: Math.round(rect('.ds-wordmark img')?.left),
        body: Math.round(rect('main > :first-child').left),
        right: Math.round(rect('header button[aria-label="Appearance"], header button:not([aria-label], .ds-wordmark)')?.right),
        height: Math.round(rect('header').height),
      };
    });
  } finally {
    await page.close();
  }
}

it('shares the outer grid', async () => {
  expect((await measure(820, 'standard', 'legacy')).logo).toBe(16)
  expect(await measure(1920, 'standard', 'none')).toMatchObject({logo:280, body:280, right:1640, height:56})
  expect(await measure(1920, 'wide', 'sidebar')).toMatchObject({logo:160, body:384, right:1760})
  expect(await measure(1920, 'wide', 'admin')).toMatchObject({logo:160, rail:160, body:384, right:1760})
  expect((await measure(1920, 'fluid', 'none')).logo).toBe(24)
  expect((await measure(320, 'standard', 'none')).logo).toBe(16)
}, 30000);

it('aligns Home and Life reports to their wordmarks on wide screens', async () => {
  for (const app of ['Home', 'tabs']) {
    expect(await measure(1920, 'standard', app)).toMatchObject({ logo: 280, body: 280 });
  }
}, 30000);

it('opens the compact Admin drawer over the main pane', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await render(page, 'wide', 'admin');
    const main = page.locator('main');
    const drawer = page.getByRole('navigation', { name: 'Primary' });
    await page.getByRole('button', { name: 'Toggle admin navigation' }).click();
    await drawer.waitFor();
    expect(await main.isVisible()).toBe(false);
    expect(await drawer.boundingBox()).toEqual(await main.boundingBox());
  } finally {
    await page.close();
  }
}, 30000);

it.each(['tabs', 'tabs-synthetic'])('keeps five links reachable and preserves history with %s', async mode => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 720 } })
  try {
    await render(page, 'standard', mode)
    const frame = page.locator('.ds-chrome')
    expect(await frame.getAttribute('data-navigation')).toBe('tabs')
    const nav = page.getByRole('navigation',{name:'Primary'})
    const desktopBrand = await page.locator('.ds-wordmark').boundingBox()
    const desktopNav = await nav.boundingBox()
    expect(desktopNav.y).toBeLessThan(56)
    expect(desktopNav.y).toBeLessThan(desktopBrand.y + desktopBrand.height)
    expect(await nav.getByRole('link').allTextContents()).toEqual(['Now','Log','Plan','Coach','Review'])
    expect(await nav.locator('[aria-current=page]').innerText()).toBe('Plan')
    await nav.getByText('Log').click()
    expect(await page.evaluate(() => history.state.usr)).toEqual({range:'week'})
    await page.goBack()
    expect(new URL(page.url()).pathname).toBe('/life/plan/goals')
    await page.evaluate(() => document.documentElement.style.fontSize='200%')
    const intermediateWidth = 820
    await page.setViewportSize({width:intermediateWidth,height:720})
    await expect.poll(() => page.evaluate(async () => {
      await document.fonts.ready;
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const mark = rect('.ds-wordmark');
      const action = rect('[aria-label="Switch household member"]');
      const row = rect('nav[aria-label=Primary]');
      return {
        inline: document.querySelector('header').hasAttribute('data-inline-tabs'),
        sameLine: action.top < mark.bottom && action.bottom > mark.top && action.left >= mark.right,
        below: row.top >= Math.max(mark.bottom, action.bottom),
        width: row.width,
      };
    })).toEqual({ inline: false, sameLine: true, below: true, width: intermediateWidth - 48 })
    await page.setViewportSize({width:320,height:720})
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320)
    expect(await page.getByLabel('Switch household member').isVisible()).toBe(true)
    expect((await nav.boundingBox()).y).toBeGreaterThan(360)
    expect(await page.getByRole('banner').count()).toBe(1)
    await nav.getByText('Review').click()
    await nav.locator('[aria-current=page]').filter({ hasText: 'Review' }).waitFor()
    await nav.evaluate(el => { el.scrollLeft = 0 })
    await page.setViewportSize({width:360,height:720})
    await expect.poll(async () => (await nav.boundingBox()).width).toBe(328)
    const activeTabVisible = async () => {
      const [active, viewport] = await Promise.all([nav.locator('[aria-current=page]').boundingBox(), nav.boundingBox()])
      return active.x >= viewport.x && active.x + active.width <= viewport.x + viewport.width
    }
    await expect.poll(activeTabVisible).toBe(true)
    await page.setViewportSize({width:320,height:720})
    await expect.poll(activeTabVisible).toBe(true)
    await page.setViewportSize({width:768,height:720})
    const [brand,links] = await Promise.all([page.locator('.ds-wordmark').boundingBox(), nav.boundingBox()])
    expect(links.y >= brand.y + brand.height || links.x >= brand.x + brand.width).toBe(true)
  } finally {
    await page.close()
  }
}, 30000)

async function customFrame(app, width) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  try {
    await render(page, 'standard', app);
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByText('1', { exact: true }).waitFor();
    return await page.evaluate(async () => {
      await document.fonts.ready;
      const logo = document.querySelector('.ds-wordmark img').getBoundingClientRect();
      const health = document.querySelector('.health-shell');
      const healthRow = health?.querySelector(innerWidth >= 768 ? '.ds-chrome__header' : '.ds-chrome__bar');
      const feed = document.querySelector('.feed-tabs');
      const regularHeight = feed?.getBoundingClientRect().height;
      feed?.classList.add('feed-tabs--compact');
      const compactHeight = feed?.getBoundingClientRect().height;
      feed?.classList.remove('feed-tabs--compact');
      const action = document.querySelector('.ds-chrome__actions button, .mantine-ActionIcon-root').getBoundingClientRect();
      return {
        bodyInset: Math.round(document.querySelector('main').getBoundingClientRect().left),
        left: Math.round(logo.left),
        top: logo.top,
        headerWidth: healthRow?.getBoundingClientRect().width,
        healthHeight: healthRow?.getBoundingClientRect().height,
        regularHeight,
        compactHeight,
        rightInset: Math.round(innerWidth - action.right),
        overflow: document.documentElement.scrollWidth - innerWidth,
        mounts: window.mounts,
      };
    });
  } finally {
    await page.close();
  }
}

it.each(['Health','Media','Feed'])('aligns %s without remounting', async app => {
  const desktop = await customFrame(app,1920)
  expect(desktop).toMatchObject({left:280,rightInset:280,overflow:0,mounts:1})
  expect(desktop.top).toBeLessThan(56)
  if (app !== 'Health') expect(desktop.bodyInset).toBe(desktop.left)
  if (app === 'Feed') {
    expect(desktop.regularHeight).toBeGreaterThanOrEqual(56)
    expect(desktop.compactHeight).toBeGreaterThanOrEqual(56)
  }
  const mobile = await customFrame(app,320)
  // The Library's last control is its gear: the icon ends at the 16 px gutter, so its 44 px box goes 12 px past it.
  expect(mobile).toMatchObject({overflow:0,left:16,rightInset:app === 'Media' ? 4 : 16})
  if (app === 'Health') {
    expect(desktop.headerWidth).toBe(1920)
    expect((await customFrame(app,1487)).headerWidth).toBe(1487)
    expect(desktop.healthHeight).toBeGreaterThanOrEqual(56)
    expect(mobile.healthHeight).toBeGreaterThanOrEqual(56)
  }
  for (const width of [768, 1200]) {
    expect(await customFrame(app,width)).toMatchObject({left:24,rightInset:24,overflow:0,mounts:1})
  }
}, 30000)

it('keeps the sibling stationary throughout a rejected refresh', async () => {
  const page = await browser.newPage();
  try {
    await render(page, 'standard', 'region');
    const marker = page.getByText('Following content');
    const top = (await marker.boundingBox()).y;
    for (const action of ['Resolve', 'Refresh', 'Reject']) {
      await page.getByRole('button', { name: action, exact: true }).click();
      const settled = { Resolve: 'Refresh', Refresh: 'Reject', Reject: 'Retry' };
      await page.getByRole('button', { name: settled[action], exact: true }).waitFor();
      expect(Math.abs((await marker.boundingBox()).y - top)).toBeLessThanOrEqual(1);
    }
  } finally {
    await page.close();
  }
});

it.each([320, 1920])('keeps the focused control clear during status changes at %ipx', async width => {
  const page = await browser.newPage({ viewport: { width, height: 720 } });
  try {
    await render(page, 'standard', 'status');
    const main = page.locator('main');
    const save = page.getByRole('button', { name: 'Save' });
    await save.focus();
    const top = (await main.boundingBox()).y;
    const status = page.getByRole('status');
    const live = await status.elementHandle();
    expect(await live.textContent()).toBe('');
    for (const [change, message] of [
      ['disconnect()', 'Reconnecting'],
      ['failSave("Save failed")', 'Save failed'],
      ['recover()', 'Save failed'],
    ]) {
      await page.evaluate(change);
      await status.getByText(message).waitFor();
      const [toast, control] = await Promise.all([status.boundingBox(), save.boundingBox()]);
      expect(toast.y + toast.height).toBeLessThanOrEqual(control.y);
      expect((await main.boundingBox()).y).toBe(top);
      expect(await save.evaluate(button => button === document.activeElement)).toBe(true);
    }
    await page.getByRole('button', { name: 'Retry' }).click();
    await page.getByText('Save failed').waitFor({ state: 'hidden', timeout: 2000 });
    expect(await live.evaluate(node => node.isConnected && node.textContent === '')).toBe(true);
    expect((await main.boundingBox()).y).toBe(top);
  } finally {
    await page.close();
  }
}, 30000);

it.each(['admin', 'tabs-unresolved', 'tabs-retry'])('keeps %s controls usable with enlarged phone text', async mode => {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  try {
    await render(page, 'wide', mode);
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    const checkBounds = async control => {
      const box = await control.boundingBox();
      expect(box.width).toBeGreaterThan(0);
      expect(box.x).toBeGreaterThanOrEqual(16);
      expect(box.x + box.width).toBeLessThanOrEqual(304);
      expect(await control.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    };
    if (mode === 'admin') {
      const trail = page.getByRole('navigation', { name: 'Breadcrumb' });
      await checkBounds(trail);
      await checkBounds(page.getByLabel('Toggle admin navigation'));
      await checkBounds(page.getByLabel('Appearance'));
      await page.getByLabel('Appearance').click();
      await page.getByRole('menuitem', { name: 'Dark' }).waitFor();
      await page.keyboard.press('Escape');
      await trail.getByRole('link', { name: 'Admin' }).click();
      await trail.getByText('Access').waitFor({ state: 'hidden' });
    } else {
      const retry = mode === 'tabs-retry';
      const button = page.getByRole('button', { name: retry ? 'Retry household members' : 'Switch household member' });
      await checkBounds(button);
      expect(await button.innerText()).toContain(retry ? 'Retry household members' : 'Choose member');
      await checkBounds(button.locator('.mantine-Button-label'));
      if (!retry) {
        await button.click();
        await page.getByRole('menuitem', { name: 'Sam' }).waitFor();
      }
    }
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
  } finally {
    await page.close();
  }
});

it('uses Health’s dashboard control roles', async () => {
  const page = await browser.newPage();
  try {
    await render(page, 'standard', 'dashboard');
    const summary = page.getByText('Summary');
    expect(await summary.evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgb(255, 0, 0)');
    expect(await summary.evaluate(node => getComputedStyle(node).color)).toBe('rgb(0, 0, 255)');
    await summary.hover();
    expect(await summary.evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgb(0, 128, 0)');
    expect(await page.getByText('Disabled').evaluate(node => getComputedStyle(node).color)).toBe('rgb(128, 0, 128)');
  } finally {
    await page.close();
  }
});
