import { expect } from '@playwright/test';
import { shellAnswer } from './appShell.fixture.mjs';

const shots = process.env.LOADING_SHOTS;

/**
 * Opens a Library page whose reads a test holds back, and measures whether it keeps still.
 * `slowCode` holds back each script and stylesheet of a first visit; its fonts come when `fonts` resolves.
 * `saved` is what an earlier visit left in this browser.
 * `answer(url)` gives the JSON for a read, or a promise of it; undefined leaves it to the shell.
 */
export async function openHeld(page, { name, url, width, answer, slowCode = 0, fonts = null, saved = {} }) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((kept) => {
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value);
    window.shifts = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.shifts.push({ value: entry.value, of: entry.sources.map(({ node }) => node?.className ?? node?.nodeName) });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  }, saved);
  let socket = null;
  await page.routeWebSocket('**/*', (connection) => { if (connection.url().endsWith('/ws')) socket = connection; });
  if (slowCode) {
    await page.route(/\.(?:js|css|woff2)(?:\?|$)/, async (route) => {
      const font = route.request().url().includes('.woff2');
      await (font && fonts ? fonts : new Promise((resolve) => { setTimeout(resolve, slowCode); }));
      await route.continue().catch(() => {});
    });
  }
  await page.route('**/api/**', async (route) => {
    const asked = new URL(route.request().url());
    const reply = await answer(asked);
    if (reply instanceof Response) {
      return route.fulfill({ status: reply.status, headers: Object.fromEntries(reply.headers), body: await reply.text() }).catch(() => {});
    }
    if (reply?.status) return route.fulfill({ status: reply.status, json: {} }).catch(() => {});
    return route.fulfill({ json: reply ?? shellAnswer(asked.pathname) }).catch(() => {});
  });
  await page.goto(url, { waitUntil: 'commit' });

  return {
    /** What a device reports about itself, over the page's link. */
    connected: () => expect.poll(() => Boolean(socket)).toBe(true),
    send: message => socket.send(JSON.stringify(message)),
    report: (id, snapshot) => socket.send(JSON.stringify({ topic: `device-state:${id}`, deviceId: id, ts: new Date().toISOString(), snapshot })),
    /** Lets the shape fade in, so a picture shows it. */
    settle: async () => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(400); },
    shoot: (step) => shots && page.screenshot({ path: `${shots}/${name}-${width}-${step}.png` }),
    /** Where the first of each selector stands: `{ [selector]: { top, left } }`. */
    places: (selectors) => page.evaluate((wanted) => Object.fromEntries(wanted.map((selector) => {
      const node = [...document.querySelectorAll(selector)].find((el) => el.getClientRects().length);
      const box = node?.getBoundingClientRect();
      return [selector, box ? { top: Math.round(box.top), left: Math.round(box.left) } : null];
    })), selectors),
    expectStill(before, after) {
      for (const [selector, at] of Object.entries(before)) {
        expect(at, `${selector} was on the page`).not.toBeNull();
        expect(after[selector], `${selector} is still on the page`).not.toBeNull();
        for (const side of ['top', 'left']) expect(Math.abs(after[selector][side] - at[side]), `${selector} ${side}`).toBeLessThanOrEqual(8);
      }
    },
    async expectNoShift() {
      const seen = await page.evaluate(() => window.shifts);
      const total = seen.reduce((sum, { value }) => sum + value, 0);
      console.log(`${name} ${width}: layout shift ${total.toFixed(4)}`);
      expect(total, JSON.stringify(seen)).toBeLessThan(0.05);
    },
  };
}
