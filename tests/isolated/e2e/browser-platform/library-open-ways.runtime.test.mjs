import { expect, test } from '@playwright/test';
import { silentWave } from '../../../_fixtures/media/silentWave.mjs';
import { builtInScreen } from '../../../../__capabilities/screen-host/server/application/builtInScreens.mjs';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

test.use({ viewport: { width: 1440, height: 850 } });

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#5b8fb9"/><rect y="500" width="1200" height="300" fill="#d9a441"/></svg>';
const note = (step) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>`;
const score = `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>${note('C')}</measure><measure number="2">${note('G')}</measure></part></score-partwise>`;
const ITEMS = {
  'immich:wave': { title: 'Sample Picture', type: 'photo', mediaType: 'image', imageUrl: '/api/fixture.svg', thumbnail: '/api/fixture.svg', metadata: { type: 'photo', width: 1200, height: 800 } },
  'plex:42': { title: 'Sample Track', type: 'track', mediaType: 'audio', capabilities: ['playable'], metadata: { type: 'track' } },
  'plex:9': { title: 'Sample Workout', type: 'episode', mediaType: 'video', capabilities: ['playable'], metadata: { type: 'episode', librarySectionID: 14 } },
  'files:docs/sample.musicxml': { title: 'Sample Score', type: 'notation', mediaType: 'notation', metadata: {} },
  'retroarch:gb/sample': { title: 'Sample Game', type: 'game', metadata: { type: 'game', runtimes: {}, library: { system: 'gb', gameId: 'sample', saves: true } } },
};

async function house(page) {
  const sent = [], asked = [];
  const context = page.context();
  await context.routeWebSocket('**/*', (socket) => socket.onMessage((raw) => sent.push(String(raw))));
  await context.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    asked.push(`${route.request().method()} ${path}`);
    if (isShellRead(path)) return route.fulfill({ json: shellAnswer(path) });
    if (path === '/api/fixture.svg') return route.fulfill({ contentType: 'image/svg+xml', body: svg });
    if (path === '/api/fixture.wav') return route.fulfill({ contentType: 'audio/wav', body: silentWave(4) });
    if (path === '/api/v1/emulator/library') return route.fulfill({ json: {
      games: [{ system: 'gb', id: 'sample', saveMode: 'battery', title: 'Sample Game', presentation: { screen: { x: 20, y: 10, width: 60, height: 80 } } }],
      viewer: { userId: 'sample', admitted: true },
    } });
    if (path.endsWith('/sample/players')) return route.fulfill({ json: {
      players: [{ id: 'sample', name: 'Sample' }], mayStartNewFor: [{ id: 'sample', name: 'Sample' }], mayJustPlay: true,
    } });
    if (path === '/api/v1/screens/window') return route.fulfill({ json: builtInScreen('window') });
    if (path === '/api/v1/fitness') return route.fulfill({ json: { plex: { library_id: 14 } } });
    if (path.includes('/proxy/media/stream/')) return route.fulfill({ contentType: 'application/xml', body: score });
    const id = Object.keys(ITEMS).find((key) => path.endsWith(`/${key}`) || path.endsWith(`/${key.replace(':', '/')}`));
    if (id && path.includes('/info/')) return route.fulfill({ json: { id, ...ITEMS[id] } });
    if (id && /\/(play|queue)\//.test(path)) {
      const track = { id, contentId: id, title: ITEMS[id].title, format: 'audio', mediaType: 'audio', mediaUrl: '/api/fixture.wav', duration: 4 };
      return route.fulfill({ json: path.includes('/queue/') ? { items: [track] } : track });
    }
    return route.fulfill({ json: {} });
  });
  return { sent, asked };
}
const item = (id) => `/library/item/${id.replace(':', '/')}`;
const inWindow = (id) => `/content/${id.replace(/^retroarch:/, 'games/')}`;

test('View here on a picture shows it large, with no bar and no playing words; Escape and Back close it', async ({ page }, info) => {
  await house(page);
  await page.goto(item('immich:wave'));
  await page.getByRole('button', { name: /^View( here)?$/ }).first().click();
  const picture = page.getByTestId('picture-view-full');
  await expect(picture).toBeVisible();
  const box = await picture.boundingBox();
  expect(box.width).toBe(1440);
  expect(box.height).toBe(850);
  await expect(page.getByText(/Starting|Playing/)).toHaveCount(0);
  expect(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight - 20).closest('[data-testid]').dataset.testid)).toBe('picture-view-full');
  await page.screenshot({ path: info.outputPath('picture.png') });
  await page.keyboard.press('Escape');
  await expect(picture).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${item('immich:wave')}$`));
  await page.goForward();
  await expect(picture).toBeVisible();
  await page.goBack();
  await expect(picture).toHaveCount(0);
});

test('Open in a new window: 16:9, one per title, and the picture hangs in art mode', async ({ page }, info) => {
  const { sent, asked } = await house(page);
  await page.goto(item('immich:wave'));
  const open = async () => {
    await page.getByRole('button', { name: /^More/ }).last().click();
    await page.getByRole('menuitem', { name: 'Open in a new window' }).click();
  };
  const [popup] = await Promise.all([page.waitForEvent('popup'), open()]);
  await expect(popup).toHaveURL(new RegExp('/content/immich:wave$'));
  await expect(popup.getByTestId('artmode-image')).toBeVisible({ timeout: 15_000 });
  await expect(popup.locator('.artmode__curtain--open')).toBeAttached({ timeout: 10_000 });
  await popup.waitForTimeout(1600);
  await popup.screenshot({ path: info.outputPath('window-picture.png') });
  await popup.reload();
  await expect(popup.getByTestId('artmode-image')).toBeVisible({ timeout: 15_000 });
  await expect(popup).toHaveURL(/content\/immich:wave$/);
  expect(asked.filter((line) => line.includes('/art/featured'))).toEqual([]);
  // Not one of the house's screens: beside its log it reports nothing under a name of its own.
  expect(sent.filter((line) => JSON.parse(line).topic !== 'logging' && /device-state|screen-presence|"window"/.test(line))).toEqual([]);
  await Promise.all([popup.waitForEvent('close'), popup.keyboard.press('Escape').catch(() => {})]);
});

test('the window plays a song and closes when it ends', async ({ page }, info) => {
  await house(page);
  await page.goto(item('plex:42'));
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.evaluate((href) => { window.open(href, 'w', 'popup,width=1280,height=720'); }, inWindow('plex:42'))]);
  await popup.waitForFunction(() => [...document.querySelectorAll('audio,video')].some((media) => media.currentTime > 0), null, { timeout: 15_000 });
  await popup.waitForTimeout(1500);
  await popup.screenshot({ path: info.outputPath('window-song.png') });
  if (!popup.isClosed()) await popup.waitForEvent('close', { timeout: 20_000 });
});

test('the window opens a score in Perform', async ({ page }, info) => {
  await house(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(inWindow('files:docs/sample.musicxml'));
  await expect(page.locator('.score-window svg').first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath('window-score.png') });
  await expect(page).toHaveURL(/content\/files:docs\/sample\.musicxml$/);
});

test('a console opens its Library list', async ({ page }) => {
  await house(page);
  await page.goto('/content/games/snes');
  await expect(page).toHaveURL(/\/library\/catalog\/games\/snes$/);
});

test('the window keeps a game at its catalog URL and opens a workout in Fitness', async ({ page }) => {
  await house(page);
  await page.goto(inWindow('retroarch:gb/sample'));
  await expect(page.getByRole('button', { name: 'Continue as Sample' })).toBeVisible();
  await expect(page).toHaveURL(/\/content\/games\/gb\/sample$/);
  for (const [width, height] of [[693, 718], [1440, 600]]) {
    await page.setViewportSize({ width, height });
    const box = await page.locator('.emulator-console').boundingBox();
    expect(box.width / box.height).toBeCloseTo(16 / 9, 3);
    expect(box.width).toBeCloseTo(Math.min(width, height * 16 / 9), 1);
    const card = await page.locator('.emulator-launch-card').boundingBox();
    expect(card.width / box.width).toBeCloseTo(0.6, 3);
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  }
  await page.goto(inWindow('plex:9'));
  await expect(page).toHaveURL(/\/fitness\/play\/9$/);
});
