/**
 * Reflex Ball rehearsal: replays one real recorded round (2026-12-18, 104 ball
 * frames) through the running server's websocket to a headless Reflex Ball page,
 * and checks the deployed build counts it the way this branch's shared code does.
 *
 * What a pass proves: the deployed page build, the server's relay of fitness
 * messages, and the counting functions agree on a real round.
 * What it does not test: the BLE radio, the garage bridge, or relay timing. The
 * frames go out in one burst and are counted by the times recorded in them.
 *
 * The sender is a plain Node websocket client publishing with
 * `source: 'fitness-simulator'`, the same way the garage bridge publishes its
 * frames (ClientIngressService relays both to every `fitness` subscriber). A
 * client with no Origin header passes the websocket origin check.
 *
 * Deployed builds without the rehearsal handler ignore these messages: their type
 * is `reflex_ball_rehearsal` and the ball frame sits under `frame`, so the
 * device router (which needs a top-level `deviceId`) and the live round never
 * see them.
 *
 * Run against the deployed server:
 *   TEST_FRONTEND_URL=<app url> [LOG_STORE_URL=<log store url>] npx playwright test \
 *     --config tests/_infrastructure/config/playwright.prod.config.mjs \
 *     tests/live/flow/fitness/reflex-ball-rehearsal.runtime.test.mjs
 */
import { test, expect } from '@playwright/test';
import WebSocket from 'ws';
import { FRONTEND_URL, getWsUrl } from '#fixtures/runtime/urls.mjs';
import { createRehearsal, resolveReflexBallConfig } from '../../../../__app_modules/wellness/fitness/shared/reflexBall.mjs';
import { roundFrames, ROUND_2026_12_18_EXPECT } from '../../../../__app_modules/wellness/fitness/shared/fixtures/reflexBallRound20261218.mjs';

const SCOPE = [
  'Reflex Ball rehearsal check.',
  '  A pass proves: the deployed page build, the server relay and the counting functions agree on a real recorded round.',
  '  It does not test: the BLE radio, the garage bridge, or relay timing (the frames are sent in one burst).',
].join('\n');

const COUNTED = ['frames', 'lightFrames', 'guardedFrames', 'assumedDrops', 'rounds', 'hits', 'bestStreak'];
const pick = (result, keys) => Object.fromEntries(keys.map((k) => [k, result?.[k]]));

/** The reflex_ball block the kiosk reads: the widget takes `fitness.reflex_ball` or `reflex_ball`. */
async function deployedReflexBallConfig(request) {
  const res = await request.get(`${FRONTEND_URL}/api/v1/fitness`);
  expect(res.status(), 'the fitness config must be served by a live backend').toBe(200);
  const body = await res.json();
  return (body?.fitness ?? body)?.reflex_ball;
}

function countLocally(block, frames) {
  const rehearsal = createRehearsal(resolveReflexBallConfig(block));
  for (const frame of frames) rehearsal.frame(frame);
  return rehearsal.finish();
}

async function sendRehearsal(id, frames) {
  const ws = new WebSocket(getWsUrl(FRONTEND_URL));
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const base = { topic: 'fitness', source: 'fitness-simulator', type: 'reflex_ball_rehearsal' };
  for (const frame of frames) ws.send(JSON.stringify({ ...base, rehearsal: { id }, frame }));
  ws.send(JSON.stringify({ ...base, rehearsal: { id, final: true } }));
  await new Promise((r) => setTimeout(r, 500));
  ws.close();
}

/** What other screens reported for this id (the garage kiosk reports too when Reflex Ball is open). */
async function reportsFromLogStore(store, id) {
  await new Promise((r) => setTimeout(r, 5_000)); // frontend logs ship in batches
  const res = await fetch(`${store}/select/logsql/query`, {
    method: 'POST',
    body: new URLSearchParams({ query: `_time:5m _msg:"fitness.reflex_ball.rehearsal.result" "${id}"`, limit: '20' }),
  });
  return (await res.text()).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('the deployed Reflex Ball counts the recorded 2026-12-18 round the same as the shared code', async ({ page, request }) => {
  console.log(SCOPE);

  const block = await deployedReflexBallConfig(request);
  const frames = roundFrames({ startAt: Date.now() - 120_000 });
  const local = countLocally(block, frames);
  console.log(`local count under the deployed config: ${JSON.stringify(local)}`);

  // Every websocket frame the page receives, so a relay failure reads apart from a build without the handler.
  const received = [];
  page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => {
    if (typeof payload === 'string' && payload.includes('reflex_ball_rehearsal')) received.push(payload);
  }));

  await page.goto(`${FRONTEND_URL}/fitness/module/reflex_ball?nokiosk`);
  await expect(page.getByTestId('reflex-ball-who'), 'the Reflex Ball page must open on its Who screen').toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000); // the widget's fitness listener mounts with the screen

  const id = `rehearsal-${Date.now()}`;
  await sendRehearsal(id, frames);

  await expect.poll(
    () => received.some((p) => p.includes(id) && p.includes('"final":true')),
    { message: 'the server did not relay the rehearsal to the page (setup problem, not a counting problem)', timeout: 10_000 },
  ).toBe(true);
  console.log(`relayed to the page: ${received.filter((p) => p.includes(id)).length} of ${frames.length + 1} messages`);

  await expect.poll(
    () => page.evaluate(() => window.__reflexBallRehearsal ?? null),
    { message: 'the deployed build did not count the rehearsal (no result, or a different count from the shared code)', timeout: 15_000 },
  ).toMatchObject({ id, ...pick(local, COUNTED) });
  const shown = await page.evaluate(() => window.__reflexBallRehearsal);
  console.log(`deployed build ${shown?.build ?? '?'} counted: ${JSON.stringify(pick(shown, COUNTED))}`);

  expect(
    pick(local, Object.keys(ROUND_2026_12_18_EXPECT)),
    'the deployed build matches the shared code, but the household reflex_ball config changed: under it this round no longer counts as recorded',
  ).toEqual({ ...ROUND_2026_12_18_EXPECT });

  const store = process.env.LOG_STORE_URL;
  if (!store) return;
  const rows = await reportsFromLogStore(store, id);
  const others = rows.filter((r) => !String(r['context.userAgent'] ?? '').includes('Headless'));
  for (const r of rows) {
    console.log(`reported: device=${r['context.deviceId'] ?? '?'} screen=${r['data.phase'] ?? '?'} build=${r['data.build'] ?? '?'} hits=${r['data.hits'] ?? '?'} bestStreak=${r['data.bestStreak'] ?? '?'} ua=${r['context.userAgent'] ?? '?'}`);
  }
  if (!others.length) console.log('garage kiosk: not on Reflex Ball');
  console.log(SCOPE);
});
