import { beforeAll, afterAll, it, expect } from 'vitest';
import { buildKiosk, kioskSizes, samplePage } from '../kioskBrowser.js';

let browser, script, css;
beforeAll(async () => { ({ browser, script, css } = await buildKiosk()); }, 60000);
afterAll(async () => { await browser?.close(); });

async function checkRoster(page, count) {
  const layout = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getTiming().iterations))
      .map(a => a.finished.catch(() => {})));
    const roster = document.querySelector('.fitness-devices');
    const bounds = roster.getBoundingClientRect();
    const cards = [...roster.querySelectorAll('.device-wrapper')];
    const boxes = cards.map(card => card.getBoundingClientRect());
    const pinned = document.querySelector('.fitness-devices-pinned').getBoundingClientRect();
    return {
      count: cards.length,
      fits: boxes.every((box, i) => box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1 &&
        box.left >= bounds.left && box.right <= bounds.right && box.height > 0 &&
        (!i || box.top >= boxes[i - 1].bottom - 1)),
      footersFit: cards.every((card, i) => [...card.querySelectorAll('.rider-equipment, .equipment-reading')].every(el => {
        const box = el.getBoundingClientRect();
        return box.height > 0 && box.top >= boxes[i].top - 1 && box.bottom <= boxes[i].bottom + 1 &&
          el.scrollHeight <= el.clientHeight + 1;
      })),
      overflow: ['auto', 'scroll'].includes(getComputedStyle(roster).overflowY),
      warningAbove: document.querySelector('.hw-warning button').getBoundingClientRect().bottom <= bounds.top,
      pinnedBelow: bounds.bottom <= pinned.top + 1 && pinned.bottom <= document.querySelector('.fitness-sidebar-media').getBoundingClientRect().top,
      clipped: [...roster.querySelectorAll('.equipment-reading, .device-stats')].filter(el =>
        el.scrollWidth > el.clientWidth + 1).map(el => el.innerText)
    };
  });
  expect(layout).toEqual({ count, fits: true, footersFit: true, overflow: false, warningAbove: true, pinnedBelow: true, clipped: [] });
}

it.each(kioskSizes)('fits $count riders at $width × $height with a receiver warning', async size => {
  const page = await samplePage(browser, script, css, size);
  try {
    await checkRoster(page, size.count);
    expect(await page.locator('.hw-warning').innerText()).toContain('1 of 2 receivers working');
    expect(await page.locator('.trust-mark').isVisible()).toBe(true);
    expect(await page.locator('.zone-untrusted').evaluate(card => {
      const name = card.querySelector('.device-name').getBoundingClientRect();
      const mark = card.querySelector('.trust-mark').getBoundingClientRect();
      return name.top >= mark.bottom || name.right <= mark.left;
    })).toBe(true);
    if (size.count > 1) expect(await page.locator('.hw-loss').innerText()).toContain('No signal');
    expect(await page.locator('.rpm-device-item').count()).toBe(1);
    expect(await page.locator('.device-wrapper img').count()).toBe(size.count);
    const rider = page.locator('.device-wrapper:has(.equipment-reading)');
    expect(await rider.locator('.device-value').innerText()).toBe('130');
    expect(await rider.locator('.equipment-reading').count()).toBe(3);
    for (const label of ['82 RPM', '112 SPM', '1456 steps', '1234 stomps', 'Asleep', '1373 punches']) {
      expect(await rider.textContent()).toContain(label);
    }
    for (const label of ['24 PPM', '603 peak']) {
      expect(await rider.locator('[data-kind="ball"] > span').filter({ hasText: label }).isVisible()).toBe(true);
    }
    const wheel = rider.locator('.equipment-reading__wheel');
    expect(await wheel.evaluate(el => getComputedStyle(el).animationName)).toBe('none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await wheel.evaluate(el => getComputedStyle(el).animationName)).toBe('rider-wheel');
  } finally { await page.close(); }
});

it('moves a sleeping ball without a sensor tick and restores the same total across views', async () => {
  const page = await samplePage(browser, script, css, { width: 1366, height: 768, count: 3 });
  try {
    const ball = page.locator('[data-equipment-control="ball"]');
    await ball.press('Enter');
    await page.getByRole('button', { name: 'Alexandra Long-Surname 1', exact: true }).tap();
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });
    expect(await ball.evaluate(el => el === document.activeElement)).toBe(true);
    expect(await ball.evaluate(el => el.closest('.device-wrapper').querySelector('img').alt))
      .toContain('Alexandra Long-Surname 1');
    expect(await page.evaluate(() => !!window.guestRequested)).toBe(false);

    for (const absent of [false, true, false]) {
      for (const fullscreen of [true, false]) {
        await page.evaluate(({ fullscreen, absent }) => window.showView(fullscreen, absent ? 'p1' : null), { fullscreen, absent });
        const card = fullscreen ? '.vital-rider' : '.fitness-devices .device-wrapper';
        await page.waitForSelector(card);
        if (!fullscreen) await checkRoster(page, absent ? 2 : 3);
        const portraits = page.locator(card + ' img');
        const names = await portraits.evaluateAll(nodes => nodes.map(n => n.alt));
        expect(names).toHaveLength(absent ? 2 : 3);
        expect(new Set(names).size).toBe(names.length);
        const attached = page.locator('.equipment-reading[data-kind="ball"]');
        const standalone = page.locator('.punching-ball-tile,.punching-ball-card');
        expect(await attached.count()).toBe(absent ? 0 : 1);
        expect(await standalone.count()).toBe(absent ? 1 : 0);
        expect(await (absent ? standalone : attached).textContent()).toContain('1373');
        if (!absent) {
          const owner = page.locator(card + ':has([data-kind="ball"]) img');
          expect(await owner.getAttribute('alt')).toContain('Alexandra Long-Surname 1');
        }
      }
    }
  } finally { await page.close(); }
});
