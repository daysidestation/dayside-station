// Songs skipped on a headset, seen on its remote: the cover stays and nothing on the page moves. Each track has its own cover address, answered late, as the station's are.
import { expect, test } from '@playwright/test';
import { idleFrame, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const ID = 'study-speaker';
const COVER = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#c07020"/><circle cx="150" cy="150" r="90" fill="#fff"/></svg>';

function headset() {
  const state = { at: 0, detailed: true, position: 3, revision: 1, tell: null, link: null };
  const track = (at) => ({ queueItemId: `hub:1:${at}`, contentId: `plex:${100 + at}`, format: 'audio', title: `Song ${at + 1}`,
    thumbnail: `/api/v1/display/plex/${100 + at}`, duration: 90 });
  const frame = () => {
    const idle = idleFrame(ID);
    if (state.link) return { ...idle, snapshot: { ...idle.snapshot, state: 'idle', currentItem: null, queue: { items: [], currentIndex: -1, upNextCount: 0 }, link: state.link } };
    const items = Array.from({ length: 8 }, (_, at) => track(at));
    return { ...idle, snapshot: { ...idle.snapshot, state: 'playing', position: state.position,
      currentItem: { ...items[state.at], ...(state.detailed && { artist: 'Sample Band', album: 'Sample Album' }) },
      queue: { items, currentIndex: state.at, upNextCount: 0 } } };
  };
  return {
    say(change) { Object.assign(state, change); state.revision += 1; state.tell?.(frame()); },
    house: {
      get revision() { return state.revision; },
      ids: () => [ID], frame: (id) => (id === ID ? frame() : null), startStatus: () => null,
      join: (send) => { state.tell = send; return () => { state.tell = null; }; },
      nextChange: (ms) => new Promise((done) => { setTimeout(done, ms); }),
      answer: (method, path) => (path.includes('played-earlier') ? Promise.resolve({ status: 200, json: { items: [{ ...track(0), startedAt: new Date(Date.now() - 60_000).toISOString() }] } }) : path.includes('started-by') ? new Promise((done) => {
        setTimeout(() => done({ status: 200, json: { deviceId: `fleet:${ID}`, startedBy: { kind: 'device', name: 'Hall button' }, at: new Date().toISOString() } }), 150);
      }) : null),
    },
  };
}

for (const width of [390, 1000, 1440]) {
  test(`skipping songs moves nothing at ${width}`, async ({ page, baseURL }) => {
    const speaker = headset();
    await page.setViewportSize({ width, height: 900 });
    await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, onDisplay: true, house: speaker.house });
    await page.route('**/api/v1/display/plex/**', async (route) => {
      await new Promise((done) => { setTimeout(done, 200); });
      await route.fulfill({ contentType: 'image/svg+xml', body: COVER });
    });
    await page.goto(`/library/devices/${ID}`);
    await expect(page.getByTestId('peek-item-title')).toHaveText('Song 1', { timeout: 20_000 });
    await expect.poll(() => page.getByTestId('peek-art').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      const seen = { blank: 0, tops: {}, frames: 0 }; window.seen = seen;
      const look = () => {
        seen.frames += 1;
        const art = document.querySelector('.np-art--remote');
        if (!art || art.querySelector('.art-frame__sign') || ![...art.querySelectorAll('img')].some((img) => img.naturalWidth > 0 && getComputedStyle(img).opacity > 0)) seen.blank += 1;
        for (const [name, at] of [['title', '[data-testid=peek-item-title]'], ['status', '[data-testid=peek-status]'], ['bar', '[data-testid=np-seek]'], ['cover', '.np-art--remote']]) {
          const box = document.querySelector(at)?.getBoundingClientRect();
          (seen.tops[name] ??= new Set()).add(box ? `${Math.round(box.top)}/${Math.round(box.height)}` : 'gone');
        }
        seen.going = requestAnimationFrame(look);
      };
      look();
    });
    for (const at of [1, 2, 3, 2]) {
      speaker.say({ at, detailed: false, position: 0.4 });
      await page.waitForTimeout(350);
      speaker.say({ detailed: true, position: 0.75 });
      await page.waitForTimeout(450);
    }
    await page.waitForTimeout(600);
    const seen = await page.evaluate(() => ({ ...window.seen, tops: Object.fromEntries(Object.entries(window.seen.tops).map(([k, v]) => [k, [...v]])) }));
    await expect(page.getByTestId('peek-item-title')).toHaveText('Song 3');
    expect(seen.frames).toBeGreaterThan(60);
    expect(seen.blank).toBe(0);
    for (const [name, places] of Object.entries(seen.tops)) expect(places, name).toHaveLength(1);
  });
}

for (const width of [390, 1000, 1440]) {
  test(`a headset switched off mid-song says so, and the song comes back, at ${width}`, async ({ page, baseURL }, info) => {
    const speaker = headset();
    await page.setViewportSize({ width, height: 900 });
    await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, onDisplay: true, house: speaker.house });
    await page.route('**/api/v1/display/plex/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: COVER }));
    await page.goto(`/library/devices/${ID}`);
    await expect(page.getByTestId('peek-item-title')).toHaveText('Song 1', { timeout: 20_000 });
    speaker.say({ link: { code: 'absent', detail: 'reconnecting — 1 try failed, next in 5 s', willReconnect: true } });
    await expect(page.getByTestId('peek-status')).toHaveText('Not connected');
    await expect(page.getByTestId('peek-away')).toContainText('Its music then plays by itself.');
    await expect(page.getByText('Nothing is lined up here')).toHaveCount(0);
    await expect(page.getByTestId('peek-add-to-queue')).toBeVisible();
    await expect(page.getByTestId('peek-last-on')).toContainText('Song 1');
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath('away.png') });
    const boxes = await page.evaluate(() => ['.np-art--remote', '.np-titles'].map((at) => document.querySelector(at)?.getBoundingClientRect().toJSON()).filter(Boolean));
    expect(boxes).toHaveLength(2); // the song it was on keeps its picture
    expect(boxes[0].right <= boxes[1].left + 1 || boxes[0].bottom <= boxes[1].top + 1).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    speaker.say({ link: null });
    await expect(page.getByTestId('peek-item-title')).toHaveText('Song 1');
    await expect(page.getByTestId('peek-away')).toHaveCount(0);
  });
}
