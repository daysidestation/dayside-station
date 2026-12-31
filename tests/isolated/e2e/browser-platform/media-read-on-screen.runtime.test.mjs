// From a book to its remote: one entry of the book's own menu sends it to a screen, this page becomes that screen's
// remote at once, and the pages are turned, zoomed, moved and closed there. The Devices page opens the same controls in place.
import { expect, test } from '@playwright/test';
import { idleFrame, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

test.use({ serviceWorkers: 'block' });

const PAGES = 12;
const manifest = (contentId, title) => ({ contentId, title, totalPages: PAGES, readingDirection: 'ltr', contents: [],
  pages: Array.from({ length: PAGES }, (_, at) => ({ index: at + 1, url: `/api/v1/proxy/komga/page/${at + 1}`, width: 900, height: 1200, label: `Page ${at + 1}`, description: `Page ${at + 1}` })) });

/** What the station says of a screen with a book open on it. */
const reading = (workId, page, zoom) => ({
  id: 'r', schema: 'reading.session', version: 1, label: 'Reading', primary: true, focused: true, payload: { workId, page, title: 'Sample Comic' },
  progress: [{ key: 'page', kind: 'pages', direction: 'up', unit: 'pages', current: page, to: page, total: PAGES, rate: 0, advancing: false, contentId: workId }],
  contexts: [{ schema: 'view', version: 1, payload: { zoom, fit: 'page', layout: 'single' } },
    { schema: 'controlTarget', version: 1, payload: { activityId: 'r', actions: ['turn', 'goTo', 'zoom', 'fit', 'pan', 'view', 'layout', 'close', 'move'] } }],
});

/** A screen that takes a book when it is sent one and does what the remote asks. `load`: what it answers to being sent one. */
function readingScreen(id, { open = null, load = { ok: true }, openAfterMs = 700 } = {}) {
  const state = { revision: 1, book: open, page: 1, view: { zoom: 1, x: 0.5, y: 0.5 }, tell: null };
  const asked = []; const loads = [];
  const frame = () => {
    const idle = idleFrame(id);
    if (!state.book) return idle;
    const item = { queueItemId: 'q1', contentId: state.book, title: 'Sample Comic', format: 'readable_paged', page: state.page };
    return { ...idle, snapshot: { ...idle.snapshot, state: 'paused', currentItem: item, queue: { items: [item], currentIndex: 0, upNextCount: 0 } } };
  };
  const activities = () => ({ version: 1, deviceId: id, revision: state.revision, observedAt: Date.now(), lastContactAt: Date.now(), status: {},
    activities: state.book ? [reading(state.book, state.page, state.view.zoom)] : [] });
  const changed = () => { state.revision += 1; state.tell?.(frame()); };
  const answers = (method, path, query, body) => {
    if (path === `device/${id}/load`) {
      loads.push(query.get('display'));
      if (load.ok) setTimeout(() => { state.book = query.get('display'); state.page = 1; changed(); }, openAfterMs);
      return { status: 200, json: load };
    }
    if (path === `device/${id}/reading`) {
      asked.push(body);
      if (body.action === 'goTo') state.page = body.page;
      if (body.action === 'turn') state.page += body.to === 'next' ? 1 : -1;
      if (body.action === 'view') state.view = { zoom: body.zoom, x: body.x, y: body.y };
      if (body.action === 'close') state.book = null;
      setTimeout(() => {
        state.tell?.({ topic: 'device-ack', deviceId: id, commandId: body.commandId, ok: true, appliedAt: new Date().toISOString() });
        changed();
      }, 60);
      return { status: 200, json: { ok: true, commandId: body.commandId } };
    }
    if (path === `device/${id}/activities`) return { status: 200, json: activities() };
    if (path === 'device/activities') return { status: 200, json: { withheld: 0, devices: [activities()] } };
    if (method === 'GET' && path.startsWith('content/manifest/')) return { status: 200, json: manifest(path.slice('content/manifest/'.length).replace('/', ':'), 'Sample Comic') };
    return null;
  };
  return {
    asked, loads,
    house: {
      get revision() { return state.revision; },
      ids: () => [id], frame: (which) => (which === id ? frame() : null),
      startStatus: () => null,
      join: (send) => { state.tell = send; return () => { state.tell = null; }; },
      nextChange: (ms) => new Promise((done) => { setTimeout(done, ms); }),
      answer: (...request) => { const found = answers(...request); return found && Promise.resolve(found); },
    },
  };
}

const PAGE_PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="900" height="1200" fill="#f3efe4"/><path d="M60 60h780v500H60zM60 600h370v540H60zM470 600h370v540H470z" fill="#8fb1c9" stroke="#222" stroke-width="8"/></svg>';

async function open(page, baseURL, width, address, screen) {
  await page.setViewportSize({ width, height: width < 768 ? 780 : 900 });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, onDisplay: true, house: screen.house });
  await page.route('**/proxy/komga/page/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: PAGE_PICTURE }));
  await page.goto(address);
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

for (const width of [390, 1440]) {
  test(`a right-click sends a book to a screen and opens its remote at ${width}px`, async ({ page, baseURL }, info) => {
    const den = readingScreen('den-tv');
    await open(page, baseURL, width, '/library/on-display', den);
    await button(page, 'Sample 2 1, Issue 1').click({ button: 'right' });
    const menu = page.getByTestId('title-menu-menu');
    const entry = menu.getByRole('menuitem', { name: /^Read on Den TV/ });
    await expect(entry.locator('svg')).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Another screen…' })).toBeVisible();
    await info.attach('menu', { body: await page.screenshot({ path: info.outputPath('menu.png') }), contentType: 'image/png' });
    await entry.click();

    // Nothing else is pressed: the remote is there, says what is coming, then has the pages.
    await expect(page).toHaveURL(/\/library\/devices\/den-tv$/);
    const panel = page.getByTestId('peek-panel');
    await expect(panel.getByTestId('peek-coming')).toContainText(/Opening .* on Den TV…/);
    await expect(panel).toContainText(`1 of ${PAGES}`);
    await expect(panel.getByTestId('peek-coming')).toHaveCount(0);
    expect(den.loads).toHaveLength(1);
    await expect(panel.getByText('When the queue ends')).toHaveCount(0);

    await button(panel, 'Next page').click();
    await expect(panel).toContainText(/2.* of 12/);
    await button(panel, 'Zoom in').click();
    await expect(panel.getByTestId('page-frame')).toBeVisible();
    const pages = panel.locator('.page-remote__pages');
    const box = await pages.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 2 + 60, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => den.asked.filter(({ action }) => action === 'view').at(-1)?.y).toBeGreaterThan(0.5);
    await page.screenshot({ path: info.outputPath('remote.png') });
    await button(panel, 'Previous page').click();
    await expect(panel).toContainText('1 of 12');
    await button(panel, 'Close on Den TV').click();
    await expect.poll(() => den.asked.at(-1)?.action).toBe('close');

    await page.goBack();
    await expect(page).toHaveURL(/\/library\/on-display$/);
  });

  test(`a device's tile opens the whole remote in place at ${width}px`, async ({ page, baseURL }, info) => {
    const den = readingScreen('den-tv', { open: 'komga:b69' });
    await open(page, baseURL, width, '/library/devices', den);
    const card = page.getByTestId('fleet-card-den-tv');
    await button(card, 'Next page').click();
    await expect.poll(() => den.asked.at(-1)?.action).toMatch(/turn|goTo/);
    await page.screenshot({ path: info.outputPath('tile.png') });
    await button(card, 'Zoom and pages').click();
    await expect(page).toHaveURL(/\/library\/devices$/);
    await button(card, 'Zoom in').click();
    await expect(card.getByTestId('page-frame')).toBeVisible();
    await expect.poll(() => den.asked.at(-1)).toMatchObject({ action: 'view' });
    await expect(button(card, 'Next page')).toHaveCount(1);
    await page.screenshot({ path: info.outputPath('expanded.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await button(card, 'Fewer controls').click();
    await expect(card.getByTestId('page-frame')).toHaveCount(0);
  });
}

test('a screen that does not take the book says so on its page, with another try', async ({ page, baseURL }, info) => {
  const den = readingScreen('den-tv', { load: { ok: false, error: 'The screen is off', failedStep: 'power' } });
  await open(page, baseURL, 1440, '/library/on-display', den);
  await button(page, 'Sample 2 1, Issue 1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Read on Den TV/ }).click();
  await expect(page).toHaveURL(/\/library\/devices\/den-tv$/);
  const again = page.getByRole('button', { name: /^(Retry|Try again)/ }).first();
  await expect(again).toBeVisible();
  await expect(page.getByTestId('peek-coming')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('failed.png') });
  await again.click();
  await expect.poll(() => den.loads.length).toBe(2);
});
