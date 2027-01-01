import { expect, test } from '@playwright/test';
import { CATALOG_ID, screenGame, stepsIn } from './screenGame.fixture.mjs';

const ADDRESS = `/app/game/${CATALOG_ID}`;
const playing = (page) => page.locator('.emulator-console canvas');
const card = (page) => page.getByRole('dialog', { name: "Child A's game" });
const menu = (page) => page.getByRole('dialog', { name: 'Game menu' });
/** Steps on the stand-in core, as it would save them now. */
const steps = (page) => page.evaluate(() => JSON.parse(new TextDecoder().decode(window.EJS_emulator.gameManager.getState())).steps);
const running = (page) => expect.poll(() => page.evaluate(() => window.EJS_emulator?.paused === false)).toBe(true);
/** Holds matching requests until released. */
function hold(fixture, word) {
  let release; const held = new Promise((resolve) => { release = resolve; });
  fixture.gates.set(word, () => held);
  return () => { fixture.gates.delete(word); release(); };
}

let fixture;
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); fixture?.cleanup(); fixture = null; });

test('by keyboard: the card, play, the menu, and Back only after the last save is answered', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await fixture.saved({ battery: 3, moment: 7 });
  await page.goto('/');
  await page.goto(ADDRESS);
  await expect(card(page)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Back to the exact moment/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await running(page);
  expect(await steps(page)).toBe(7);

  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  expect(await steps(page)).toBe(7);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(8);

  const release = hold(fixture, 'PUT /api/v1/emulator/checkpoint');
  await page.evaluate(() => history.back());
  await expect(page.getByText('Saving progress…')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(playing(page)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(ADDRESS);
  expect(stepsIn((await fixture.repository.read(fixture.key)).snapshot)).toBe(7);
  release();
  await expect(playing(page)).toHaveCount(0);
  await expect(page).toHaveURL(/^[^/]+\/\/[^/]+\/$/);
  const last = await fixture.repository.read(fixture.key);
  expect(stepsIn(last.snapshot)).toBe(8);
  expect(last.origin).toMatchObject({ actor: 'adult-a', deviceId: 'office-tv' });
  expect(fixture.saves.map((save) => save.body.sendId)).toEqual(['send-1']);
  await expect.poll(() => fixture.sentGames.read('send-1').closed?.why).toBe('screen');

  // Opened again by hand: nobody's time, nobody's saves.
  await page.goto(ADDRESS);
  await running(page);
  expect(await steps(page)).toBe(0);
  expect(fixture.reports.at(-1).userId).toBeNull();
});

test('by gamepad: the card and Exit game, with nothing of the arcade before or after', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await fixture.saved({ battery: 3, moment: 7 });
  await page.goto(ADDRESS);
  await page.evaluate(() => window.__plugPad());
  await expect(card(page)).toBeVisible();
  await page.waitForTimeout(150);
  await fixture.pad(13);
  await fixture.pad(0);
  await running(page);
  expect(await steps(page)).toBe(3);
  await fixture.pad(15);
  await expect.poll(() => steps(page)).toBe(4);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeVisible();
  await page.waitForTimeout(150);
  for (let press = 0; press < 40 && !(await page.getByRole('button', { name: 'Exit game' }).evaluate((node) => node === document.activeElement)); press += 1) await fixture.pad(13);
  await fixture.pad(0);
  await expect(playing(page)).toHaveCount(0);
  await expect(page.getByText('Other Game')).toHaveCount(0);
  expect(stepsIn((await fixture.repository.read(fixture.key)).snapshot)).toBe(4);
  await expect.poll(() => fixture.sentGames.read('send-1').closed?.why).toBe('player');
});

test('the card says whose game it is and who started it, and leads back to before somebody else did', async ({ page }) => {
  fixture = await screenGame(page, { sent: { startedBy: 'child-a' } });
  const own = await fixture.saved({ battery: 3, moment: 3 });
  const visit = await fixture.saved({ battery: 9, moment: 9, by: 'adult-a' });
  await page.goto(ADDRESS);
  await expect(card(page)).toContainText('Sample Game');
  await expect(card(page)).toContainText(/Last played .* on Den TV\./);
  await expect(card(page)).not.toContainText('Started by');
  const back = page.getByRole('button', { name: /^Back to the save from .*, before Adult A started this game/ });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await running(page);
  expect(await steps(page)).toBe(3);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toContainText('Child A');
  const history = await fixture.repository.history(fixture.key);
  expect(history[0]).toMatchObject({ kind: 'recover', restoredFrom: own.revision });
  expect(history.map(({ revision }) => revision)).toContain(visit.revision);
});

test('the way back opens the exact moment the card names, not the older save made in the game', async ({ page }) => {
  // Saved in the game at 3:00, played on to 4:40; then a parent played.
  const on = (hours, minutes) => { const day = new Date(); day.setDate(day.getDate() - 1); day.setHours(hours, minutes, 0, 0); return day; };
  fixture = await screenGame(page, { sent: { startedBy: 'child-a' } });
  await fixture.saved({ battery: 1, moment: 1, at: on(14, 0) });
  await fixture.saved({ battery: 1, moment: 2, at: on(14, 30) });
  await fixture.saved({ battery: 3, moment: 3, at: on(15, 0) });
  const own = await fixture.saved({ battery: 3, moment: 7, at: on(16, 40) });
  await fixture.saved({ battery: 9, moment: 9, at: on(17, 0), by: 'adult-a' });
  await page.goto(ADDRESS);
  await page.getByRole('button', { name: /^Back to the save from yesterday, 4:40 PM, before Adult A started this game/ }).click();
  await running(page);
  expect(await steps(page)).toBe(7);
  expect(await page.evaluate(() => window.__restored)).toEqual(['moment', 'save']);
  const [back] = await fixture.repository.history(fixture.key);
  expect(back).toMatchObject({ kind: 'recover', restoredFrom: own.revision, oneCapture: true, capturedAt: own.capturedAt, batteryAt: on(15, 0).toISOString() });
  // Should the page end before the next save, that moment is still there, at its own time.
  await page.goto('/');
  await page.goto(ADDRESS);
  await expect(page.getByRole('button', { name: /^Back to the exact moment/ })).toContainText('Yesterday, 4:40 PM');
  await expect(page.getByRole('button', { name: /^Continue the saved game/ })).toContainText('Saved in the game yesterday, 3:00 PM.');
});

test('a game that cannot save here says so before it starts, and keeps nothing', async ({ page }) => {
  fixture = await screenGame(page, { game: { savesHere: false }, sent: { player: null } });
  await page.goto(ADDRESS);
  await expect(page.getByRole('dialog', { name: 'Sample Game' })).toContainText('This game cannot save here');
  await expect(playing(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  await page.evaluate(() => history.back());
  await expect(playing(page)).toHaveCount(0);
  expect(fixture.saves).toEqual([]);
});

test('closing with no network keeps the last save here; the next opening sends it, under its own send', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await page.goto(ADDRESS);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  fixture.gates.set('PUT /api/v1/emulator/checkpoint', () => 'cut');
  await page.evaluate(() => history.back());
  await expect(playing(page)).toHaveCount(0);
  expect(await fixture.repository.read(fixture.key)).toBeNull();
  fixture.gates.clear();
  fixture.send({ sendId: 'send-2', startedBy: 'child-a' });
  await page.goto(ADDRESS);
  await expect(card(page)).toBeVisible();
  expect(stepsIn((await fixture.repository.read(fixture.key)).snapshot)).toBe(1);
  expect(fixture.saves.map((save) => save.body.sendId)).toEqual(['send-1']);
  expect((await fixture.repository.read(fixture.key)).origin.actor).toBe('adult-a');
});

test('a save kept on a screen goes to the server by itself, with no game opened again', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await page.goto(`/screen/office-tv?display=app:game/${CATALOG_ID}`);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  fixture.gates.set('PUT /api/v1/emulator/checkpoint', () => 'cut');
  await page.evaluate(() => history.back());
  await expect(playing(page)).toHaveCount(0);
  await expect.poll(() => fixture.sentGames.read('send-1').closed).toBeTruthy();
  expect(await fixture.repository.read(fixture.key)).toBeNull();
  fixture.gates.clear();
  await page.goto('/screen/office-tv');
  await expect.poll(async () => (await fixture.repository.read(fixture.key))?.origin.actor).toBe('adult-a');
  expect(stepsIn((await fixture.repository.read(fixture.key)).snapshot)).toBe(1);
  expect(fixture.saves.map((save) => save.body.sendId)).toEqual(['send-1']);
});

test('a refused save keeps the game on the screen, also when another item is sent', async ({ page }) => {
  fixture = await screenGame(page);
  await page.goto(`/screen/office-tv?display=app:game/${CATALOG_ID}`);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  // The player's progress moved on elsewhere: this save would overwrite it.
  await fixture.saved({ battery: 5, moment: 5 });
  fixture.command('display', { contentId: 'app:game/gb/other-game-usa' });
  await expect(page.getByText('Progress changed since this game was loaded')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole('heading', { name: 'Sample Game' })).toBeAttached();
  await expect(page.getByRole('heading', { name: 'Other Game' })).toHaveCount(0);
  expect(stepsIn((await fixture.repository.read(fixture.key)).battery)).toBe(5);
});

test('a game whose send has ended says that it is kept here, closes, and is saved when it is sent again', async ({ page }, info) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await page.goto(ADDRESS);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  fixture.sentGames.revoke('send-1');
  await page.evaluate(() => history.back());
  await expect(page.getByText(/Your game is kept on this screen/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('7-kept-here.png') });
  await expect(playing(page)).toHaveCount(0);
  expect(await fixture.repository.read(fixture.key)).toBeNull();
  fixture.send({ sendId: 'send-2' });
  await page.goto(ADDRESS);
  await expect(card(page)).toBeVisible();
  const last = await fixture.repository.read(fixture.key);
  expect(stepsIn(last.snapshot)).toBe(1);
  expect(last.origin.actor).toBeNull();
});

test('a server that hangs holds the screen for 8 seconds at most, and the save is kept', async ({ page }) => {
  fixture = await screenGame(page);
  await page.goto(`/screen/office-tv?display=app:game/${CATALOG_ID}`);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  const release = hold(fixture, 'PUT /api/v1/emulator/checkpoint');
  const asked = Date.now();
  fixture.command('display', { contentId: 'app:game/gb/other-game-usa' });
  await expect(page.getByRole('heading', { name: 'Other Game' })).toBeAttached({ timeout: 12_000 });
  expect(Date.now() - asked).toBeGreaterThan(7_000);
  expect(Date.now() - asked).toBeLessThan(11_000);
  release();
  await expect.poll(async () => { const head = await fixture.repository.read(fixture.key); return head && stepsIn(head.snapshot); }).toBe(1);
});

test('a page reloaded in play goes on as the same send', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' }, settings: { autosaveSeconds: 1 } });
  await page.goto(ADDRESS);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await fixture.repository.read(fixture.key))?.battery && stepsIn((await fixture.repository.read(fixture.key)).battery)).toBe(1);
  await page.reload();
  await expect(card(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await running(page);
  expect(await steps(page)).toBe(1);
  expect(new Set(fixture.saves.map((save) => save.body.sendId))).toEqual(new Set(['send-1']));
  expect(fixture.sentGames.read('send-1').closed).toBeNull();
});

test('on a screen page Escape opens the menu, and Back on the phone remote saves and closes', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await page.goto(`/screen/office-tv?display=app:game/${CATALOG_ID}`);
  await running(page);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  const release = hold(fixture, 'PUT /api/v1/emulator/checkpoint');
  fixture.command('input', { action: 'escape' });
  await expect(page.getByText('Saving progress…')).toBeVisible();
  await expect(playing(page)).toBeVisible();
  release();
  await expect(playing(page)).toHaveCount(0);
  expect(stepsIn((await fixture.repository.read(fixture.key)).snapshot)).toBe(1);
});

test('another item sent in play waits for the save', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await page.goto(`/screen/office-tv?display=app:game/${CATALOG_ID}`);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  const release = hold(fixture, 'PUT /api/v1/emulator/checkpoint');
  fixture.command('display', { contentId: 'app:game/gb/other-game-usa' });
  await page.waitForTimeout(500);
  await expect(page.getByRole('heading', { name: 'Sample Game' })).toBeAttached();
  release();
  await expect(page.getByRole('heading', { name: 'Other Game' })).toBeAttached();
  expect(stepsIn((await fixture.repository.read(fixture.key)).snapshot)).toBe(1);
});

test('the same game sent again while the first still saves: each sitting saves under its own send', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await page.goto(`/screen/office-tv?display=app:game/${CATALOG_ID}`);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  const release = hold(fixture, 'PUT /api/v1/emulator/checkpoint');
  await page.evaluate(() => { window.__first = window.EJS_emulator; });
  fixture.send({ sendId: 'send-2', startedBy: 'child-a' });
  fixture.command('display', { contentId: `app:game/${CATALOG_ID}` });
  await expect(page.getByText('Saving progress…')).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.EJS_emulator === window.__first)).toBe(true);
  expect(await fixture.repository.read(fixture.key)).toBeNull();
  release();
  await expect(card(page)).toBeVisible();
  const first = await fixture.repository.read(fixture.key);
  expect(stepsIn(first.snapshot)).toBe(1);
  expect(first.origin.actor).toBe('adult-a');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.EJS_emulator && window.EJS_emulator !== window.__first && !window.EJS_emulator.paused)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(2);
  fixture.command('input', { action: 'escape' });
  await expect(playing(page)).toHaveCount(0);
  const second = await fixture.repository.read(fixture.key);
  expect(stepsIn(second.snapshot)).toBe(2);
  expect(second.origin.actor).toBe('child-a');
  expect(second.sessionId).not.toBe(first.sessionId);
  expect(fixture.saves.map((save) => [save.body.sendId, save.status])).toEqual([['send-1', 200], ['send-2', 200]]);
});

test('a muted screen hears no sound from the game', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('screen-volume-office-tv', JSON.stringify({ master: 0 })));
  fixture = await screenGame(page);
  await page.goto(`/screen/office-tv?display=app:game/${CATALOG_ID}`);
  await running(page);
  expect(await page.evaluate(() => [window.EJS_volume, window.EJS_emulator.volume])).toEqual([0, 0]);
});

test('a new game starts at the beginning with no card, once, and the older save stays in the history', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1', start: 'new' }, settings: { autosaveSeconds: 1 } });
  const before = await fixture.saved({ battery: 3, moment: 7 });
  await page.goto(ADDRESS);
  await running(page);
  await expect(card(page)).toHaveCount(0);
  expect(await steps(page)).toBe(0);
  await page.keyboard.press('ArrowRight');
  const head = () => fixture.repository.read(fixture.key);
  await expect.poll(async () => ((await head()).battery ? stepsIn((await head()).battery) : null)).toBe(1);
  await page.reload();
  await expect(card(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await running(page);
  expect(await steps(page)).toBe(1);
  expect(fixture.saves.filter((save) => save.path.endsWith('/reset'))).toHaveLength(1);
  expect(stepsIn((await fixture.repository.readRevision(fixture.key, before.revision)).battery)).toBe(3);
});

test('a game opened by hand outside the play hours says when games open again', async ({ page }, info) => {
  fixture = await screenGame(page, { sent: null, start: { allowed: false, code: 'OUTSIDE_SCHEDULE', opensAgain: 'tomorrow at 3:00 PM' } });
  await page.goto('/');
  await page.goto(ADDRESS);
  await expect(page.getByRole('alert')).toContainText('Games are closed now');
  await expect(page.getByRole('alert')).toContainText('They open again tomorrow at 3:00 PM.');
  await page.screenshot({ path: info.outputPath('closed-hours.png') });
  await expect(playing(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Close' }).press('Enter');
  await expect(page).toHaveURL(/^[^/]+\/\/[^/]+\/$/);
  expect(fixture.reports).toEqual([]);
});

test('a game that is not here says so and closes by itself', async ({ page }) => {
  fixture = await screenGame(page);
  await page.goto('/');
  await page.goto('/app/game/gb/no-such-game');
  await expect(page.getByRole('heading', { name: 'This game is not on this server' })).toBeVisible();
  await expect(page.getByText('Other Game')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'This game is not on this server' })).toHaveCount(0, { timeout: 12_000 });
  expect(new URL(page.url()).pathname).toBe('/');
});

for (const [width, height] of [[1920, 1080], [1280, 720]]) {
  test(`the opening, the card, play, the menu and "not found" at ${width}x${height}`, async ({ page }, info) => {
    const shot = (name) => page.screenshot({ path: info.outputPath(`${name}-${height}.png`) });
    await page.setViewportSize({ width, height });
    fixture = await screenGame(page);
    await fixture.saved({ battery: 3, moment: 7 });
    let release = hold(fixture, 'emulator/library');
    await page.goto(ADDRESS);
    await expect(page.locator('.screen-game__cover')).toBeVisible();
    await shot('1-opening');
    let next = hold(fixture, 'GET /api/v1/emulator/checkpoint'); release();
    await expect(page.getByText('Loading saved progress…')).toBeVisible();
    await shot('2-loading-save');
    next();
    await expect(card(page)).toBeVisible();
    await shot('3-card');
    await page.keyboard.press('Enter');
    await running(page);
    await page.waitForTimeout(300);
    await shot('4-play');
    await page.keyboard.press('Escape');
    await expect(menu(page)).toBeVisible();
    await shot('5-menu');
    await page.goto('/app/game/gb/no-such-game');
    await expect(page.getByRole('heading', { name: 'This game is not on this server' })).toBeVisible();
    await shot('6-not-found');
  });
}

const HOUR = 60 * 60 * 1000;
const before = (hours) => new Date(Date.now() - hours * HOUR);
/** The player saved in the game, and played on for a while. */
async function played(fixture) {
  await fixture.saved({ battery: 1, moment: 1, at: before(100) });
  await fixture.saved({ battery: 1, moment: 2, at: before(99) });
  await fixture.saved({ battery: 3, moment: 3, at: before(3) });
  await fixture.saved({ battery: 3, moment: 7, at: before(2) });
}
const own = { startedBy: 'child-a' };
test('a game without saves starts without another Play prompt', async ({ page }) => {
  fixture = await screenGame(page, { game: { savesHere: false }, sent: { player: null } });
  await page.goto(ADDRESS);
  await running(page);
  await expect(page.locator('.emulator-launch-card')).toHaveCount(0);
});

const CARDS = {
  'own-game': { sent: own, seed: played },
  'started-by-a-parent': { seed: played },
  'back-to-before-a-parent': { sent: own, seed: async (f) => { await played(f); await f.saved({ battery: 9, moment: 9, at: before(1), by: 'adult-a' }); } },
  'moment-only': { game: { saveMode: 'state' }, seed: (f) => f.saved({ battery: null, moment: 7, at: before(26) }) },
  'long-names': { game: { title: 'The Extraordinary Adventures of the Sample Game Heroes and the Lost Kingdom of the Seventh Moon, Gold Edition' },
    people: { 'child-a': 'Bartholomew-Alexander Featherstonehaugh', 'adult-a': 'Grandmother Wilhelmina Featherstonehaugh' },
    seed: async (f) => { await played(f); await f.saved({ battery: 9, moment: 9, at: before(1), by: 'adult-a' }); } },
};
for (const [name, { seed, ...options }] of Object.entries(CARDS)) {
  test(`the start card "${name}" fits a TV and a phone`, async ({ page }, info) => {
    fixture = await screenGame(page, options);
    await seed?.(fixture);
    for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await page.goto(ADDRESS);
      const sheet = page.locator('.emulator-launch-card');
      await expect(sheet.getByRole('button').first()).toBeFocused();
      const [images, overflow] = await sheet.evaluate(async (node) => {
        await Promise.all([...node.querySelectorAll('img')].map((image) => image.decode()));
        return [[...node.querySelectorAll('img')].filter(image => image.getClientRects().length).length, node.scrollWidth - node.clientWidth];
      });
      expect(images).toBe(1); // The player's picture stays inside the bezel.
      expect(overflow).toBe(0);
      if (width > 1000) expect(await sheet.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0);
      await page.screenshot({ path: info.outputPath(`${name}-${width}x${height}.png`) });
    }
  });
}

const FAILURES = {
  NO_COPY: { address: '/app/game/gb/no-such-game', title: 'This game is not on this server', close: 'Close' },
  'NO_COPY of a game with saves': { gate: ['/emulator/rom/', 404], noFile: true, title: 'This game is not on this server', close: 'Exit game' },
  ROM_REFUSED: { gate: ['/emulator/rom/', 403], title: 'This screen is not allowed to open this game', close: 'Exit game' },
  'NO_COPY of a game that cannot save': { gate: ['/emulator/rom/', 404], unsavable: true, title: 'This game is not on this server', close: 'Exit game' },
  'ROM_REFUSED of a game that cannot save': { gate: ['/emulator/rom/', 403], unsavable: true, title: 'This screen is not allowed to open this game', close: 'Exit game' },
  CORE_FAILED: { gate: ['/emulator/engine/cores/', 500], title: 'The game did not start', close: 'Exit game' },
};
for (const [name, { address = ADDRESS, gate, unsavable = false, noFile = false, title, close }] of Object.entries(FAILURES)) {
  const [code] = name.split(' ');
  test(`a game that does not start says why, reports ${name} without words, and can be closed`, async ({ page }, info) => {
    fixture = await screenGame(page, unsavable ? { game: { savesHere: false }, sent: { player: null } } : { sent: { startedBy: 'child-a' } });
    if (gate) fixture.gates.set(gate[0], () => gate[1]);
    // The save server reads the same file, and would fail on it too.
    const saveReads = [];
    if (noFile) fixture.gates.set('/emulator/checkpoint/', () => { saveReads.push(1); return 404; });
    for (const [width, height] of [[1920, 1080], [1280, 720]]) {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      fixture.reports.length = 0;
      await page.goto(address);
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await expect.poll(() => fixture.reports.filter(({ observation }) => observation.failure).map(({ observation }) => [observation.loaded, observation.failure, observation.content.contentId]))
        .toEqual([[false, { code }, `arcade:${address.replace('/app/game/', '')}`]]);
      expect(saveReads).toEqual([]);
      await page.screenshot({ path: info.outputPath(`failed-${name.replaceAll(' ', '-')}-${width}x${height}.png`) });
    }
    const button = page.getByRole('button', { name: close, exact: true });
    for (let press = 0; press < 3 && !await button.evaluate((node) => node === document.activeElement); press += 1) await page.keyboard.press('ArrowRight');
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
  });
}
