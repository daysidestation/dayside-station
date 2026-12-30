import { expect, test } from '@playwright/test';
import { CATALOG_ID, screenGame, stepsIn } from './screenGame.fixture.mjs';

const ADDRESS = `/app/game/${CATALOG_ID}`;
const playing = (page) => page.locator('.emulator-console canvas');
const card = (page) => page.getByRole('dialog', { name: 'Choose your saved game' });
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
  await expect(page.getByRole('button', { name: 'Continue your save' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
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
  expect(new URL(page.url()).pathname).toBe('/');
  const last = await fixture.repository.read(fixture.key);
  expect(stepsIn(last.snapshot)).toBe(8);
  expect(last.origin).toMatchObject({ actor: 'adult-a', deviceId: 'office-tv' });
  expect(fixture.saves.map((save) => save.body.sendId)).toEqual(['send-1']);
});

test('by gamepad: the card and Exit game, with nothing of the arcade before or after', async ({ page }) => {
  fixture = await screenGame(page);
  await fixture.saved({ battery: 3, moment: 7 });
  await page.goto(ADDRESS);
  await page.evaluate(() => window.__plugPad());
  await expect(card(page)).toBeVisible();
  await page.waitForTimeout(150);
  await fixture.pad(13);
  await fixture.pad(0);
  await running(page);
  expect(await steps(page)).toBe(7);
  await fixture.pad(15);
  await expect.poll(() => steps(page)).toBe(8);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeVisible();
  await page.waitForTimeout(150);
  for (let press = 0; press < 40 && !(await page.getByRole('button', { name: 'Exit game' }).evaluate((node) => node === document.activeElement)); press += 1) await fixture.pad(13);
  await fixture.pad(0);
  await expect(playing(page)).toHaveCount(0);
  await expect(page.getByText('Other Game')).toHaveCount(0);
  expect(stepsIn((await fixture.repository.read(fixture.key)).snapshot)).toBe(8);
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

test('a refused save keeps the game on the screen with its words; sending the game again lets it save and close', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await page.goto(ADDRESS);
  await running(page);
  await page.keyboard.press('ArrowRight');
  fixture.sentGames.revoke('send-1');
  await page.evaluate(() => history.back());
  await expect(page.getByText('To save here, send this game to this screen')).toBeVisible();
  await expect(playing(page)).toBeVisible();
  fixture.send({ sendId: 'send-2' });
  await page.evaluate(() => history.back());
  await expect(playing(page)).toHaveCount(0);
  const last = await fixture.repository.read(fixture.key);
  expect(stepsIn(last.snapshot)).toBe(1);
  expect(last.origin.actor).toBeNull();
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

test('another item sent in play waits for the save; refused, the game stays', async ({ page }) => {
  fixture = await screenGame(page, { sent: { sendId: 'send-1' } });
  await page.goto(`/screen/office-tv?display=app:game/${CATALOG_ID}`);
  await running(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(1);
  fixture.sentGames.revoke('send-1');
  fixture.command('display', { contentId: 'app:game/gb/other-game-usa' });
  await expect(page.getByText('To save here, send this game to this screen')).toBeVisible();
  await expect(playing(page)).toBeVisible();
  fixture.send({ sendId: 'send-2' });
  const release = hold(fixture, 'PUT /api/v1/emulator/checkpoint');
  fixture.command('display', { contentId: 'app:game/gb/other-game-usa' });
  await page.waitForTimeout(300);
  await expect(page.getByRole('heading', { name: 'Sample Game' })).toBeAttached();
  release();
  await expect(page.getByRole('heading', { name: 'Other Game' })).toBeAttached();
  expect(stepsIn((await fixture.repository.read(fixture.key)).snapshot)).toBe(1);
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
    await expect(page.getByText('Loading…')).toBeVisible();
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
