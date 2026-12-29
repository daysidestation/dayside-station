import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { buildKiosk, kioskSizes, samplePage } from '../kioskBrowser.js';

let browser, script, css;
beforeAll(async () => { ({ browser, script, css } = await buildKiosk()); }, 60000);
afterAll(async () => { await browser?.close(); });

async function mount(width, height, people = 6, equipment = 2, stacked = false) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.setContent(`<style>*{box-sizing:border-box}body{margin:0}${css}</style><div id="player" class="fitness-player mode-fullscreen" style="position:relative;background:linear-gradient(135deg,#243746,#14242c);width:${width}px;height:${height}px"><div id="content" class="fitness-player-content" style="position:relative;width:100%;height:100%"></div></div>`);
  await page.evaluate(({ people, equipment, stacked }) => {
    window.observerDisconnects=0;const NativeObserver=window.ResizeObserver;window.ResizeObserver=class extends NativeObserver {disconnect(){window.observerDisconnects++;super.disconnect();}};
    window.fixture = {
      ...(stacked && {
        fitnessSessionInstance: {
          getEquipmentRider: id => ({ 'bike-0': 'sensor-0', 'bike-1': 'sensor-4' })[id],
          getEquipmentUser: () => 'sensor-0',
        },
        punchingBallActivities: { ball: { equipmentId: 'ball', seenThisSession: true, sessionPunches: 1373 } },
      }),
      heartRateDevices: Array.from({ length: people }, (_, i) => ({ deviceId: `sensor-${i}`, heartRate: 130, connectionState: 'connected' })),
      getUserByDevice: id => ({ id, name: id }),
      rpmDevices: Array.from({ length: Math.max(0, equipment - 1) }, (_, i) => ({ deviceId: `bike-${i}`, cadence: 80 })),
      pressureMatActivities: equipment ? { mat: { equipmentId: 'mat', seenThisSession: true, lastActivityAt: Date.now(), active: true, online: true, stepsPerMinute: 50, sessionSteps: 125, sessionStomps: 10 } } : {},
    };
  }, { people, equipment, stacked });
  await page.addScriptTag({ content: script });
  await page.evaluate(() => window.renderOverlay());
  await page.waitForFunction(() => document.querySelector('.fullscreen-vitals-overlay')?.getBoundingClientRect().width > 0);
  return page;
}

async function geometry(page) {
  return page.evaluate(() => {
    const box = el => { const r = el.getBoundingClientRect(); return { x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height }; };
    const overlay = document.querySelector('.fullscreen-vitals-overlay');
    return { parent:box(document.getElementById('player')), overlay:box(overlay), fab:box(document.querySelector('.fitness-player__voice-memo-fab')),
      tiles:[...overlay.querySelectorAll('.equipment-reading,.circular-user-avatar,.vital-rpm,.step-mat-tile')].map(box),
      hr:[...overlay.querySelectorAll('.circular-user-avatar')].map(box),
      equipment:[...overlay.querySelectorAll('.vital-rpm,.step-mat-tile')].map(box) };
  });
}
function expectNoOverlap(tiles) {
  for (const [i, a] of tiles.entries()) {
    for (const b of tiles.slice(i + 1)) {
      expect(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y).toBe(true);
    }
  }
}
function expectFits(g) {
  const overlaps=g.fab.x < g.overlay.right && g.fab.right > g.overlay.x && g.fab.y < g.overlay.bottom && g.fab.bottom > g.overlay.y;
  expect(overlaps, JSON.stringify({overlay:g.overlay,fab:g.fab,parent:g.parent})).toBe(false);
  expect(g.overlay.width).toBeLessThanOrEqual(Math.min(320,g.parent.width*0.3)+0.1);
  expect(g.overlay.height).toBeLessThanOrEqual(g.parent.height*0.55+0.1);
  for(const tile of g.tiles) {
    expect(tile.x).toBeGreaterThanOrEqual(g.overlay.x-0.1);
    expect(tile.right).toBeLessThanOrEqual(g.overlay.right+0.1);
    expect(tile.y).toBeGreaterThanOrEqual(g.overlay.y-0.1);
    expect(tile.bottom).toBeLessThanOrEqual(g.overlay.bottom+0.1);
  }
  for(const tile of g.hr) expect(Math.abs(tile.width-tile.height)).toBeLessThan(0.1);
}

describe('FullscreenVitalsOverlay browser geometry', () => {
  it('fits six round avatars and a shared bike/mat row and toggles its anchor', async () => {
    const page = await mount(1280,720);
    try {
      const g = await geometry(page); expectFits(g);
      await page.locator('#player').screenshot({path:'/tmp/fullscreen-vitals-six-user.png'});
      expect(g.hr).toHaveLength(6); expect(g.equipment).toHaveLength(2);
      expect(Math.abs((g.equipment[0].y+g.equipment[0].height/2)-(g.equipment[1].y+g.equipment[1].height/2))).toBeLessThan(0.1);
      await page.locator('.fullscreen-vitals-overlay').click();
      await page.waitForFunction(() => document.querySelector('.fullscreen-vitals-overlay').classList.contains('anchor-left'));
      const left = await geometry(page); expectFits(left); expect(left.overlay.x).toBeLessThan(g.overlay.x);
      await page.evaluate(()=>window.unmountOverlay());
      expect(await page.evaluate(()=>window.observerDisconnects)).toBe(1);
    } finally { await page.close(); }
  });
  it('reflows when only the parent shrinks and scales a crowded roster within its budget', async () => {
    const page = await mount(1280,720,12,4);
    try {
      expectFits(await geometry(page));
      await page.evaluate(() => {const p=document.getElementById('player');p.style.width='480px';p.style.height='270px';});
      await page.waitForFunction(() => document.querySelector('.fullscreen-vitals-overlay').getBoundingClientRect().width <=144.1);
      expectFits(await geometry(page));
    } finally { await page.close(); }
  });
});

it('fits uneven stacks across rows at both anchors without overlapping portraits or meters', async () => {
  const page = await mount(1280, 720, 6, 4, true);
  try {
    const overlay = page.locator('.fullscreen-vitals-overlay');
    for (const anchor of ['right', 'left']) {
      await page.waitForSelector('.anchor-' + anchor);
      const g = await geometry(page);
      expectFits(g);
      expect(g.tiles).toHaveLength(11);
      expect(g.equipment).toHaveLength(1);
      expect(await page.locator(".equipment-reading").count()).toBe(4);
      expect(await page.getByRole('button', { name: /bike-0 80 RPM Step Mat 50 SPM Punching Ball 1373 punches/ }).count()).toBe(1);
      expect(g.hr[4].y).toBeGreaterThan(g.hr[0].bottom);
      expectNoOverlap(g.tiles);
      await overlay.press(anchor === 'right' ? 'Enter' : 'Space');
    }
    await page.waitForSelector('.anchor-right');
  } finally { await page.close(); }
});

it.each(kioskSizes)('fits $count riders at $width × $height in both corners', async size => {
  const page = await samplePage(browser, script, css, size, true);
  try {
    for (const anchor of ['right', 'left']) {
      await page.waitForSelector('.anchor-' + anchor);
      const g = await geometry(page);
      expectFits(g);
      expect(g.hr).toHaveLength(size.count);
      expect(g.equipment).toHaveLength(1);
      expect(await page.locator('.circular-user-avatar.inactive').count()).toBe(size.count > 1 ? 1 : 0);
      expect(await page.locator('.vital-rider:has(.equipment-reading) .hr-value').innerText()).toBe('130');
      const pills = page.locator('.equipment-reading');
      expect(await pills.allTextContents()).toEqual(['82 RPM', '112 SPM', '1373 punches']);
      expect(await page.locator('.vital-rider:has(.equipment-reading)').count()).toBe(1);
      expect(await pills.evaluateAll(nodes => nodes.every(node => {
        const box = node.getBoundingClientRect();
        const value = node.querySelector('strong').getBoundingClientRect();
        return value.height >= 9 && value.top >= box.top && value.bottom <= box.bottom &&
          node.scrollWidth <= node.clientWidth && node.innerText.trim().length > 0;
      }))).toBe(true);
      expectNoOverlap(g.tiles);
      await page.locator('.fullscreen-vitals-overlay').tap();
    }
  } finally { await page.close(); }
});
