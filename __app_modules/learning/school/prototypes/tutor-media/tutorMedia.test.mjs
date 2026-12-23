// @vitest-environment node
/** Needs LIVEKIT_SERVER (the server binary) and LIVEKIT_CLIENT (livekit-client.esm.mjs). See the prototype's reference page. */
import { mkdtempSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { LiveKitRooms } from '../../../../../__backend/src/1_adapters/media-session/LiveKitRooms.mjs';
import { buildPages } from './build.mjs';
import { startMediaServer } from './media.mjs';
import { startStation } from './station.case.mjs';

const { LIVEKIT_SERVER: binary, LIVEKIT_CLIENT: sdk } = process.env, ready = Boolean(binary && sdk);
const test = (name, act) => it.skipIf(!ready)(name, act, 180_000);
const logs = [];
let media, rooms, station, browser, pages;
const open = [];
afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') for (const one of open) console.log(one.url(), await one.locator('body').innerText().catch(() => 'closed'));
  if (task.result?.state === 'fail') console.log(logs.splice(0).join('\n').split('\n').map(line => line.slice(0, 700)).join('\n').slice(-30000));
  for (const one of open.splice(0)) await one.context().close();
});
const until = (read, timeout = 20_000) => expect.poll(read, { timeout, interval: 100 });

async function page(url, { relay = false } = {}) {
  const one = await (await browser.newContext({ permissions: ['camera', 'microphone'] })).newPage();
  open.push(one);
  one.on('console', message => ['error', 'warning'].includes(message.type()) && logs.push('console: ' + message.text().slice(0, 300)));
  one.on('pageerror', error => logs.push('page: ' + error.message));
  await one.goto(`http://127.0.0.1:${station.port}${relay ? url.replace(/(#|$)/, '?relay$1') : url}`);
  return one;
}
const frames = (one, person) => one.evaluate(who => { const video = [...document.querySelectorAll('video')].find(row => row.dataset.person.startsWith(who)); return video?.getVideoPlaybackQuality().totalVideoFrames ?? 0; }, person);
async function moving(one, person) { await until(() => frames(one, person)).toBeGreaterThan(5); const at = await frames(one, person); await until(() => frames(one, person)).toBeGreaterThan(at + 5); }
/** Written to LIVEKIT_REPORT when it is set. Chromium's test picture moves more than a person does. */
async function measure(label, ones) {
  if (!process.env.LIVEKIT_REPORT) return;
  const read = async () => { const [cpu, ticks] = [await readFile(`/proc/${media.pid}/stat`, 'utf8'), Date.now()];
    const [used, system] = cpu.slice(cpu.lastIndexOf(')') + 2).split(' ').slice(11, 13).map(Number);
    return { cpu: used + system, at: ticks, sent: (await Promise.all(ones.map(one => one.evaluate(() => window.mediaRoute())))).map(rows => rows.reduce((sum, row) => sum + row.sent, 0)) }; };
  await ones[0].waitForTimeout(8000);
  const from = await read(); await ones[0].waitForTimeout(10_000); const to = await read(), seconds = (to.at - from.at) / 1000;
  const rss = (await readFile(`/proc/${media.pid}/status`, 'utf8')).match(/VmRSS:\s+(\d+)/)[1];
  await appendFile(process.env.LIVEKIT_REPORT, JSON.stringify({ label, sentKbps: to.sent.map((bytes, index) => Math.round((bytes - from.sent[index]) * 8 / seconds / 1000)), serverCpuPercent: Math.round(to.cpu - from.cpu) / seconds, serverMb: Math.round(rss / 1024) }) + '\n');
}
/** A client of the tester's own, holding only a credential. */
const join = (one, credential) => one.evaluate(`import('/livekit-client.js').then(({ Room }) => new Room().connect(${JSON.stringify(credential.url)}, ${JSON.stringify(credential.token)}, { maxRetries: 0 })).then(() => 'joined', error => 'refused: ' + error.message)`);
const state = one => one.getByTestId('media').textContent();

beforeAll(async () => {
  if (!ready) return;
  pages = await buildPages(mkdtempSync(path.join(tmpdir(), 'tutor-pages-')));
  media = await startMediaServer({ binary, log: text => logs.push(text) });
  rooms = new LiveKitRooms(media);
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
}, 120_000);
afterAll(async () => { await browser?.close(); await station?.close(); await media?.stop(); });

async function lesson(options, how) {
  await station?.close();
  await rooms.close('lesson-fractions').catch(() => {});
  await rooms.open('lesson-fractions');
  station = await startStation({ rooms, pages, sdk });
  await until(() => station.state()).toBe('online');
  const learner = await page('/learner', how), tutor = await page('/tutor' + await station.invite(options), how);
  return { learner, tutor };
}

test('a tutor and a learner see each other, and School records the answer once through a media outage', async () => {
  const { learner, tutor } = await lesson();
  await moving(learner, 'tutor'); await moving(tutor, 'learner');
  expect(await learner.getByRole('status').textContent()).toContain('can see and hear you');
  await tutor.getByRole('button', { name: 'Turn camera off' }).click();
  await until(() => tutor.getByRole('button', { name: 'Turn camera on' }).count()).toBe(1);
  await learner.getByRole('button', { name: 'Mute' }).click();
  await until(() => learner.getByRole('button', { name: 'Unmute' }).count()).toBe(1);
  expect((await rooms.people(station.room)).find(row => row.identity === 'learner').tracks.find(row => row.type !== 'VIDEO' && row.type !== 1).muted).toBe(true);

  await tutor.getByRole('button', { name: 'Ask the question' }).click();
  await learner.locator('.checkpoint-quiz').waitFor();
  // The question covers the page, and the learner can still turn the camera off.
  await learner.getByRole('button', { name: 'Turn camera off' }).click();
  await learner.getByRole('button', { name: 'Turn camera on' }).click();
  const before = await station.school();
  // The media server stops. The lesson does not.
  await media.stop();
  await until(() => state(learner)).not.toBe('connected');
  expect(await learner.locator('.checkpoint-quiz').count()).toBe(1);
  expect(await station.school()).toEqual(before);
  await tutor.getByRole('button', { name: 'Ask the question' }).click();
  const choice = learner.locator('.school-item__choice').filter({ hasText: String(station.answer) }).first();
  const wrong = learner.locator('.school-item__choice').filter({ hasNotText: String(station.answer) }).first();
  await wrong.click(); await wrong.click();
  await until(() => learner.locator('.school-item__choice').first().isEnabled()).toBe(true);
  await learner.waitForTimeout(300);
  await choice.click(); await choice.click();
  await until(() => tutor.getByTestId('progress').textContent()).toBe('answered');
  const cleared = async () => (await station.school()).filter(row => row.type === 'checkpoint_cleared');
  expect(await cleared()).toHaveLength(1);
  expect(station.lesson.position).toBe(120);

  media = await startMediaServer({ binary, log: text => logs.push(text) });
  station.useRooms(rooms = new LiveKitRooms(media));
  await rooms.open(station.room);
  // The learner's picture returns by itself. The tutor's camera was off, and stays off until the tutor turns it on.
  await until(() => frames(tutor, 'learner'), 90_000).toBeGreaterThan(5);
  await until(() => state(tutor), 30_000).toBe('connected');
  expect(await learner.locator('video[data-person^="tutor"]').count()).toBe(0);
  expect(await learner.getByRole('button', { name: 'Unmute' }).count()).toBe(1);
  await tutor.getByRole('button', { name: 'Turn camera on' }).click();
  await moving(learner, 'tutor');
  expect(await cleared()).toHaveLength(1);
  expect(await station.school()).toHaveLength(before.length + 1);
  expect(station.lesson.position).toBe(120);
});

test('ending the session removes the tutor, stops the camera and refuses the old credential', async () => {
  const { learner, tutor } = await lesson();
  await moving(learner, 'tutor');
  const old = await tutor.evaluate(() => window.guest.request('tutor.media', 'fractions'));
  await measure('one tutor and one learner, direct', [learner, tutor]);
  station.end();
  await until(() => tutor.getByTestId('note').textContent()).toBe('This link is no longer active.');
  await until(() => rooms.people(station.room).then(rows => rows.map(row => row.identity))).toEqual([]);
  await until(() => learner.locator('video').count()).toBe(0);
  expect(await learner.getByRole('status').count()).toBe(0);
  const again = await join(tutor, old);
  expect(again).toContain('refused');
  expect(await tutor.evaluate(() => window.guest.request('tutor.media', 'fractions').then(() => 'given', error => error.code))).toBe('session_invalid');
});

test('a lease that runs out ends the media, and an expired credential is refused', async () => {
  const { learner, tutor } = await lesson({ lasts: 12_000 });
  await moving(learner, 'tutor');
  await until(() => rooms.people(station.room).then(rows => rows.length), 25_000).toBe(0);
  await until(() => learner.locator('video').count()).toBe(0);
  const late = rooms.credential(station.room, 'tutor-late', { seconds: -70 });
  expect(await join(tutor, late)).toContain('refused');
});

// Chromium sends no TURN request to a loopback address, so this needs one of this machine's own network addresses.
it.skipIf(!ready || !process.env.LIVEKIT_ADDRESS)('media works when only the TURN server can be used', async () => {
  await media.stop();
  media = await startMediaServer({ binary, address: process.env.LIVEKIT_ADDRESS, log: text => logs.push(text) });
  rooms = new LiveKitRooms(media);
  const { learner, tutor } = await lesson({}, { relay: true });
  await moving(learner, 'tutor'); await moving(tutor, 'learner');
  const routes = await Promise.all([learner, tutor].map(one => one.evaluate(() => window.mediaRoute())));
  await measure('one tutor and one learner, TURN only', [learner, tutor]);
  for (const route of routes.flat()) expect(route.kind).toBe('relay');
  expect(routes.flat().length).toBeGreaterThan(0);
}, 180_000);
