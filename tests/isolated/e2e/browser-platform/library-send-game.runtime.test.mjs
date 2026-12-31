import { expect, test } from '@playwright/test';
import { FILM } from './library-capture/worstCaseHousehold.fixture.mjs';
import { stepsIn } from './screenGame.fixture.mjs';
import { OTHER, SAMPLE, UNSAVED, sendGameHouse } from './sendGame.fixture.mjs';

// A member's own Library page, the station's own code, and the page of each TV. Everybody and every game is made up.
test.describe.configure({ timeout: 60_000 });

let house, pages = [];
test.beforeEach(async () => { pages = []; house = await sendGameHouse(); });
test.afterEach(async () => {
  for (const page of pages) { await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close(); }
  await house.stop();
});
const newPage = async (browser, width, height) => {
  const page = await (await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' })).newPage();
  pages.push(page);
  return page;
};
/** A TV that is on, and has said that it runs Game Boy games. */
const screen = async (browser, id = 'office-tv') => {
  const page = await newPage(browser, 1280, 720);
  await house.screen(page, id);
  await expect.poll(() => house.handlers.capabilitiesOf(id)?.games).toContain('gb:web');
  return page;
};
const library = async (browser, baseURL, options) => {
  const page = await newPage(browser, 390, 844);
  await house.library(page, { origin: baseURL, ...options });
  return page;
};
const dialog = (page) => page.getByRole('dialog', { name: /^Play / });
const pick = (page, id = 'office-tv') => page.getByTestId(`picker-device-${id}`).click();
/** Sends the game whose page is open, as the member would: whose game, when that is asked, and where. */
const send = async (page, { whose = 'game-saved-child-a', to = 'office-tv' } = {}) => {
  await page.getByTestId('detail-play').click();
  if (whose) await page.getByTestId(whose).click();
  await pick(page, to);
};
/** Answers the question about what is on that screen. `before`: what holds until the answer. */
const replace = async (page, title, before = () => {}) => {
  await expect(dialog(page)).toContainText(`Replace ${title}?`);
  before();
  // A second tap within half a second is no answer (PickerRow.jsx).
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Play here instead' }).click();
};
const playing = (page) => page.locator('.emulator-console canvas');
const card = (page) => page.getByRole('dialog', { name: "Child A's game" });
const steps = (page) => page.evaluate(() => JSON.parse(new TextDecoder().decode(window.EJS_emulator.gameManager.getState())).steps);
const running = (page) => expect.poll(() => page.evaluate(() => window.EJS_emulator?.paused === false)).toBe(true);
/** Plays on from the card, one step. */
const playOn = async (page) => {
  await expect(card(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await running(page);
  const before = await steps(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => steps(page)).toBe(before + 1);
};
/** Holds matching requests until released. */
const hold = (word) => {
  let release; const held = new Promise((resolve) => { release = resolve; });
  house.gates.set(word, () => held);
  return () => { house.gates.delete(word); release(); };
};
const SAVE = 'PUT /api/v1/emulator/checkpoint/gb/sample-game';
/** The phone is put away and looked at again: the page reads the household's lists afresh. */
const lookAgain = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
/** The film is on that TV, and its picture moves. */
const filmPlays = async (page) => {
  await expect(page.locator('video')).toBeVisible({ timeout: 20_000 });
  const at = () => page.locator('video').evaluate((video) => video.currentTime);
  await expect.poll(at).toBeGreaterThan(0);
  const before = await at();
  await expect.poll(at).toBeGreaterThan(before);
  // The clip is 22 seconds long. It starts over, so that a slow machine does not find it ended.
  await page.locator('video').evaluate((video) => { video.loop = true; });
};
const savedSteps = async () => stepsIn((await house.save()).snapshot);

test('1. a parent sends a child\'s game: the screen says whose it is and who started it', async ({ browser, baseURL }, info) => {
  await house.saved({ battery: 3, moment: 7 });
  const tv = await screen(browser), phone = await library(browser, baseURL);
  await send(phone);
  await expect(card(tv)).toBeVisible();
  await expect(card(tv)).toContainText('Adult A');
  await tv.screenshot({ path: info.outputPath('card.png') });
  await expect(dialog(phone)).toHaveCount(0);
  await phone.screenshot({ path: info.outputPath('sent.png') });
  expect(house.loads).toHaveLength(1);
  expect(house.loads[0]).toMatchObject({ screen: 'office-tv', player: 'child-a' });
});

test('2. a child cannot send another child\'s game: the server refuses, and the screen does not change', async ({ browser, baseURL }, info) => {
  await house.saved({ battery: 3, moment: 7 });
  const tv = await screen(browser), before = tv.url(), phone = await library(browser, baseURL, { who: 'child-b' });
  await phone.getByTestId('detail-play').click();
  await expect(phone.getByTestId('picker-device-office-tv')).toBeVisible();
  await expect(phone.getByTestId('game-saved-child-a')).toHaveCount(0);
  await phone.keyboard.press('Escape');
  // A list that says otherwise, as one read before the household changed its mind, opens nothing either.
  const listed = await (await fetch(`${house.url}/api/v1/emulator/games/gb/sample-game/players`, { headers: { 'x-test-who': 'member:adult-a', 'x-dayside-device': 'browser:adult-a' } })).json();
  await phone.route('**/games/gb/sample-game/players', (route) => route.fulfill({ json: listed }));
  await phone.reload();
  await send(phone);
  await expect(phone.getByTestId('screen-handle-state')).toContainText("You can only start your own game, or your child's");
  await phone.screenshot({ path: info.outputPath('refused.png') });
  await tv.waitForTimeout(1_000);
  await expect(playing(tv)).toHaveCount(0);
  await expect(card(tv)).toHaveCount(0);
  expect(tv.url()).toBe(before);
});

test('3. a game that keeps no progress is sent without a question', async ({ browser, baseURL }, info) => {
  const tv = await screen(browser), phone = await library(browser, baseURL, { game: UNSAVED });
  await phone.getByTestId('detail-play').click();
  await expect(phone.getByTestId('picker-device-office-tv')).toBeVisible();
  await expect(phone.getByRole('group', { name: 'Whose game' })).toHaveCount(0);
  await phone.screenshot({ path: info.outputPath('no-question.png') });
  await expect(dialog(phone)).toContainText('This game keeps no progress here: nothing is saved.');
  await pick(phone);
  await expect(tv.locator('.emulator-launch-card')).toBeVisible();
  await tv.screenshot({ path: info.outputPath('tv.png') });
  await tv.keyboard.press('Enter');
  await running(tv);
  expect(house.loads).toHaveLength(1);
});

test('4 and 5. "Save and stop" from the phone saves before the game leaves, and another screen goes on from there', async ({ browser, baseURL }, info) => {
  await house.saved({ battery: 3, moment: 7 });
  const office = await screen(browser), phone = await library(browser, baseURL);
  await send(phone);
  await playOn(office);
  await phone.goto('/library/devices');
  await phone.getByRole('button', { name: 'Save and stop', exact: true }).click();
  const release = hold(SAVE);
  await phone.getByRole('button', { name: 'Yes, save and stop' }).click();
  await expect(office.getByText('Saving progress…')).toBeVisible();
  await office.waitForTimeout(500);
  await expect(playing(office)).toBeVisible();
  expect(await savedSteps()).toBe(7);
  release();
  await expect(playing(office)).toHaveCount(0);
  expect(await savedSteps()).toBe(8);
  await phone.screenshot({ path: info.outputPath('stopped.png') });

  const den = await screen(browser, 'den-tv');
  const again = await library(browser, baseURL);
  await send(again, { to: 'den-tv' });
  await playOn(den);
  expect(await steps(den)).toBe(9);
});

test('6. a film sent over a running game waits for the save', async ({ browser, baseURL }) => {
  await house.saved({ battery: 3, moment: 7 });
  const tv = await screen(browser), phone = await library(browser, baseURL);
  await send(phone);
  await playOn(tv);
  const release = hold(SAVE);
  const film = await library(browser, baseURL, { aim: 'office-tv', at: FILM.contentId });
  await film.getByTestId('detail-play-now').click();
  await expect(tv.getByText('Saving progress…')).toBeVisible();
  await expect(playing(tv)).toBeVisible();
  release();
  await expect(playing(tv)).toHaveCount(0);
  expect(await savedSteps()).toBe(8);
  await filmPlays(tv);
});

test('7. a second game over the first: the last save of the first is taken', async ({ browser, baseURL }) => {
  await house.saved({ battery: 3, moment: 7 });
  const tv = await screen(browser), phone = await library(browser, baseURL);
  await send(phone);
  await playOn(tv);
  await phone.goto(`/library/item/retroarch:${OTHER}`);
  await send(phone, { whose: null });
  await replace(phone, 'Sample Game', () => expect(house.loads).toHaveLength(1));
  await expect(tv.getByRole('heading', { name: 'Other Game' }).first()).toBeAttached({ timeout: 20_000 });
  expect(await savedSteps()).toBe(8);
  expect(house.loads[1]).toMatchObject({ player: 'adult-a' });
});

test('8. the screen\'s page loaded again in play is the normal page: no game, and no film from before', async ({ browser, baseURL }) => {
  await house.saved({ battery: 3, moment: 7 });
  const tv = await screen(browser);
  const phone = await library(browser, baseURL, { aim: 'office-tv', at: FILM.contentId });
  await phone.getByTestId('detail-play-now').click();
  await expect.poll(() => house.loads.length).toBe(1);
  await filmPlays(tv);
  await expect.poll(() => house.liveness.getLastSnapshot('office-tv')?.snapshot.currentItem?.contentId).toBe(FILM.contentId);
  await phone.goto(`/library/item/retroarch:${SAMPLE}`);
  await phone.getByTestId('detail-play').click();
  await phone.getByTestId('game-saved-child-a').click();
  await replace(phone, 'The Paper Kite');
  await playOn(tv);
  await tv.reload();
  await expect.poll(() => house.handlers.capabilitiesOf('office-tv')?.games).toContain('gb:web');
  await tv.waitForTimeout(3_000);
  await expect(playing(tv)).toHaveCount(0);
  await expect(card(tv)).toHaveCount(0);
  await expect(tv.locator('video, .video-player')).toHaveCount(0);
  expect(new URL(tv.url()).pathname + new URL(tv.url()).search).toBe('/screen/office-tv');
});

test('9. the card left up for two minutes: the sender still sees that it started', async ({ browser, baseURL }, info) => {
  test.setTimeout(200_000);
  await house.saved({ battery: 3, moment: 7 });
  const tv = await screen(browser), phone = await library(browser, baseURL);
  await send(phone);
  await expect(card(tv)).toBeVisible();
  // The game is open there and waits for its player.
  const started = async () => {
    await expect(phone.getByTestId('screen-handle')).toContainText('Sample Game · Office TV');
    await expect(phone.getByTestId('screen-handle-state')).toHaveText('Paused');
  };
  await started();
  await tv.waitForTimeout(125_000);
  await expect(card(tv)).toBeVisible();
  await started();
  await phone.screenshot({ path: info.outputPath('after-two-minutes.png') });
});

test('10. a TV that comes back after the choice gets nothing without a press', async ({ browser, baseURL }, info) => {
  await house.saved({ battery: 3, moment: 7 });
  await screen(browser);
  const phone = await library(browser, baseURL, { aim: 'den-tv' });
  await phone.getByTestId('detail-play').click();
  await phone.getByTestId('game-saved-child-a').click();
  await expect(phone.getByTestId('picker-device-office-tv')).toBeVisible();
  await expect(phone.getByTestId('picker-device-den-tv')).toHaveCount(0);
  const den = await screen(browser, 'den-tv');
  await lookAgain(phone);
  await phone.screenshot({ path: info.outputPath('back.png') });
  await expect(phone.getByTestId('picker-device-den-tv')).toBeVisible();
  expect(house.loads).toEqual([]);
  await expect(card(den)).toHaveCount(0);
  await pick(phone, 'den-tv');
  await expect(card(den)).toBeVisible();
  expect(house.loads.map((load) => load.screen)).toEqual(['den-tv']);
});

test('11. a film for two TVs of which one goes and comes back: the press starts only the one that the button named', async ({ browser, baseURL }, info) => {
  await screen(browser);
  const den = await screen(browser, 'den-tv');
  const phone = await library(browser, baseURL, { aim: ['den-tv', 'office-tv'], at: FILM.contentId });
  await phone.getByTestId('detail-play-choose').click();
  await phone.getByText('Choose several screens…').click();
  const button = phone.getByTestId('picker-submit');
  await expect(button).toHaveText('Play on Den TV + Office TV');
  house.away.add('den-tv');
  await lookAgain(phone);
  await expect(button).toHaveText('Play on Office TV');
  house.away.clear();
  await lookAgain(phone);
  await expect(phone.getByTestId('picker-device-den-tv')).toHaveAttribute('aria-pressed', 'false');
  await expect(button).toHaveText('Play on Office TV');
  await phone.screenshot({ path: info.outputPath('back.png') });
  await button.click();
  await expect.poll(() => house.liveness.getLastSnapshot('office-tv')?.snapshot.currentItem?.contentId).toBe(FILM.contentId);
  expect(house.loads.map((load) => load.screen)).toEqual(['office-tv']);
  await expect(den.locator('video, .video-player')).toHaveCount(0);
});

test('12. "Save and stop" on the device\'s own page saves before the game leaves', async ({ browser, baseURL }, info) => {
  await house.saved({ battery: 3, moment: 7 });
  const tv = await screen(browser), phone = await library(browser, baseURL);
  await send(phone);
  await playOn(tv);
  const bar = phone.getByTestId('screen-handle');
  await expect(bar.getByRole('button', { name: /^(Pause|Stop|Next)/ })).toHaveCount(0);
  await bar.locator('.screen-handle-open').click();
  await phone.getByRole('button', { name: 'Save and stop', exact: true }).click();
  await expect(phone.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0);
  await expect(phone.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
  await phone.screenshot({ path: info.outputPath('asked.png') });
  const release = hold(SAVE);
  await phone.getByRole('button', { name: 'Yes, save and stop' }).click();
  await expect(tv.getByText('Saving progress…')).toBeVisible();
  await tv.waitForTimeout(500);
  await expect(playing(tv)).toBeVisible();
  expect(await savedSteps()).toBe(7);
  release();
  await expect(playing(tv)).toHaveCount(0);
  expect(await savedSteps()).toBe(8);
});

/** Play hours that are over for today, or not yet begun: one hour, half a day from now (the household is on UTC). */
const closedNow = () => {
  const hour = (new Date().getUTCHours() + 12) % 24;
  const window = { start: `${String(hour).padStart(2, '0')}:00`, end: `${String(hour).padStart(2, '0')}:59` };
  return Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((day) => [day, [window]]));
};

test('13. outside the play hours a child cannot send even their own game, and is told so', async ({ browser, baseURL }, info) => {
  await house.saved({ battery: 3, moment: 7 });
  house.playHours(closedNow());
  const tv = await screen(browser), phone = await library(browser, baseURL, { who: 'child-a' });
  await send(phone);
  await expect(phone.getByTestId('screen-handle-state')).toContainText('Games are not available right now');
  await phone.screenshot({ path: info.outputPath('refused.png') });
  await tv.waitForTimeout(1_000);
  await expect(card(tv)).toHaveCount(0);
  expect(await savedSteps()).toBe(7);
});

test('14. a parent is not bound by them, also for a child\'s game, and it plays', async ({ browser, baseURL }) => {
  await house.saved({ battery: 3, moment: 7 });
  house.playHours(closedNow());
  const tv = await screen(browser), phone = await library(browser, baseURL);
  await send(phone);
  await playOn(tv);
});

test('15. a game goes on from its save alone, and a film sent after it from where it was stopped', async ({ browser, baseURL }) => {
  await house.saved({ battery: 3, moment: 7 });
  const place = (contentId, playhead, duration) => ({ contentId, title: contentId === FILM.contentId ? FILM.title : 'Sample Game', playhead, duration,
    finished: false, reason: 'unfinished', lastPlayed: new Date(Date.now() - 3_600_000).toISOString(), playedOn: { deviceId: 'fleet:den-tv' } });
  const partway = [place(`retroarch:${SAMPLE}`, 600, 1800), place(FILM.contentId, 10, 22)];
  const tv = await screen(browser), phone = await library(browser, baseURL, { partway });
  await expect(phone.getByTestId('detail-play')).toBeVisible();
  await expect(phone.getByText(/Resume|10:00/)).toHaveCount(0);
  await send(phone);
  await playOn(tv);
  expect(await steps(tv)).toBe(8);
  expect(JSON.stringify(house.loads)).not.toContain('600');

  const film = await library(browser, baseURL, { aim: 'office-tv', at: FILM.contentId, partway });
  await expect(film.getByTestId('detail-play-now')).toContainText('Resume');
  expect(house.reports).toEqual([]);
  await film.getByTestId('detail-play-now').click();
  await expect(playing(tv)).toHaveCount(0);
  expect(await savedSteps()).toBe(8);
  await filmPlays(tv);
  expect(await tv.locator('video').evaluate((video) => video.currentTime)).toBeGreaterThanOrEqual(9.5);
});

test('16. a TV that is turned off saves the game first, and goes off also when the save has no answer', async ({ browser, baseURL }) => {
  await house.saved({ battery: 3, moment: 7 });
  const tv = await screen(browser), phone = await library(browser, baseURL);
  await send(phone);
  await playOn(tv);
  // The station has heard from the screen that there is something to save.
  const maySave = () => expect.poll(() => house.liveness.activityService.savingControlsOf('office-tv')).toHaveLength(1);
  const turnOff = () => fetch(`${house.url}/api/v1/device/office-tv/off`, { headers: { 'x-test-who': 'member:adult-a' } });
  await maySave();
  const release = hold(SAVE);
  const answer = turnOff();
  await expect(tv.getByText('Saving progress…')).toBeVisible();
  expect(house.off).toEqual([]);
  release();
  expect((await answer).ok).toBe(true);
  expect(house.off).toEqual(['office-tv']);
  expect(await savedSteps()).toBe(8);

  await send(await library(browser, baseURL));
  await playOn(tv);
  await maySave();
  const never = hold(SAVE);
  expect((await turnOff()).ok).toBe(true);
  expect(house.off).toEqual(['office-tv', 'office-tv']);
  never();
});

test('17. Stop all ends the films, leaves the game on and says so, with the way to end it', async ({ browser, baseURL }, info) => {
  await house.saved({ battery: 3, moment: 7 });
  house.away.delete('attic-tv');
  const [tv, den, attic] = [await screen(browser), await screen(browser, 'den-tv'), await screen(browser, 'attic-tv')];
  const phone = await library(browser, baseURL);
  await send(phone);
  await playOn(tv);
  await expect(phone.getByText('Sample Game · Office TV')).toBeVisible();
  await expect(phone.getByText(/is now playing/)).toHaveCount(0);
  for (const [page, id] of [[den, 'den-tv'], [attic, 'attic-tv']]) {
    await fetch(`${house.url}/api/v1/device/${id}/load?play=${encodeURIComponent(FILM.contentId)}`, { headers: { 'x-test-who': 'member:adult-a' } });
    await filmPlays(page);
  }
  await phone.goto('/library/devices');
  await phone.getByTestId('house-stop-all').click();
  const tray = phone.getByTestId('dispatch-tray');
  await expect(tray).toContainText('Left on: Sample Game on Office TV');
  await expect.poll(() => den.locator('video').evaluate((video) => video.paused)).toBe(true);
  await expect(playing(tv)).toBeVisible();
  await phone.setViewportSize({ width: 360, height: 780 });
  await phone.screenshot({ path: info.outputPath('left-on.png') });
  await tray.getByRole('button', { name: 'Save and stop' }).click();
  await tray.getByRole('button', { name: 'Yes, save and stop' }).click();
  await expect(playing(tv)).toHaveCount(0);
  await expect(tray).not.toContainText('Left on');
  expect(await savedSteps()).toBe(8);
});

test('18. the page of a game that is on a screen offers no Pause, and saves and stops it', async ({ browser, baseURL }, info) => {
  await house.saved({ battery: 3, moment: 7 });
  const tv = await screen(browser), phone = await library(browser, baseURL);
  await send(phone);
  await playOn(tv);
  const on = phone.getByTestId('detail-playing-on');
  await expect(on).toContainText('On Office TV');
  await expect(phone.getByRole('button', { name: /^(Pause|Resume)/ })).toHaveCount(0);
  await expect(on.getByRole('button', { name: /^Save and stop/ })).toBeVisible();
  await phone.setViewportSize({ width: 360, height: 780 });
  await phone.screenshot({ path: info.outputPath('on-screen.png') });
  await on.getByRole('button', { name: 'Save and stop: Sample Game on Office TV', exact: true }).click();
  await phone.screenshot({ path: info.outputPath('asked.png') });
  await on.getByRole('button', { name: 'Yes, save and stop: Sample Game on Office TV', exact: true }).click();
  await expect(playing(tv)).toHaveCount(0);
  expect(await savedSteps()).toBe(8);
});
