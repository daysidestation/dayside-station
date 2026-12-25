#!/usr/bin/env node
/**
 * Rehearses the demo's filmed scenes before a shoot.
 *
 *   DEMO_PASSWORD=… node tools/config/rehearse-demo.mjs --url https://demo.example.com [--scene id] [--out folder]
 *
 * It plays each scene the station lists with the Director's own buttons, in a
 * real browser, while actors (rehearse-demo-actors.mjs) do what the cues tell
 * people to do. Then it sets the scene again and compares: everything has to be
 * as it was before the first take. Everything people added to the demo is lost,
 * as with any start.
 *
 * It leaves a picture of every window at every step, report.json and report.md.
 * The exit code is 1 when anything failed. Any address that is not a demo
 * household is refused before a password is sent or a button is pressed.
 */
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { ACTORS } from './rehearse-demo-actors.mjs';

const PASSWORD = 'DEMO_PASSWORD';
const HEAD = 'olive';
const SETTING_MINUTES = 8;

export class Refusal extends Error {}

/** The address of a demo household. Asks the station the way its own pages do. */
export async function demoAt(address, fetcher = fetch) {
  let url;
  try { url = new URL(address); } catch { throw new Refusal('Say which demo: --url https://demo.example.com'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Refusal('The address has to be a plain http or https one.');
  let context;
  try {
    const response = await fetcher(`${url.origin}/api/v1/auth/context`, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
    context = response.ok ? await response.json() : null;
  } catch { context = null; }
  if (!context) throw new Refusal(`${url.origin} does not answer as a Dayside Station.`);
  if (context.demo !== true) throw new Refusal(`${url.origin} is not a demo household. Nothing was pressed.`);
  return url.origin;
}

/**
 * What went differently from `changes` between two readings of the household.
 * A reading is { id: { name, values: { what: number } } }; `changes` is
 * { 'id.what': number | 'more' | 'less' }, and everything it does not name has to be the same.
 */
export function compare(before, after, changes = {}) {
  const found = [];
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  const seen = new Set();
  for (const id of names) {
    const [was, is] = [before[id]?.values ?? {}, after[id]?.values ?? {}];
    for (const what of new Set([...Object.keys(was), ...Object.keys(is)])) {
      const change = changes[`${id}.${what}`];
      seen.add(`${id}.${what}`);
      const [from, to] = [was[what], is[what]];
      const by = Math.round((to - from) * 1e6) / 1e6;
      if (change === 'more' ? by > 0 : change === 'less' ? by < 0 : by === (change ?? 0)) continue;
      const wanted = change === undefined ? 'should be the same' : `should be ${change > 0 ? '+' : ''}${change}`;
      found.push(`${(before[id] ?? after[id]).name}, ${what}: ${from ?? 'nothing'} to ${to ?? 'nothing'}, ${wanted}`);
    }
  }
  for (const name of Object.keys(changes)) if (!seen.has(name)) found.push(`${name} could not be read`);
  return found;
}

/** What a take changed and setting the scene again did not put back. */
export function leftBehind(before, after, retake) {
  return Object.entries(before).flatMap(([id, { name, values }]) => Object.keys(values)
    .filter((what) => after[id]?.values[what] !== values[what] && retake[id]?.values[what] === after[id]?.values[what])
    .map((what) => `${name}, ${what}`));
}

/**
 * The demo's day goes on by itself: at six, Robin has done a workout and was paid.
 * Numbers can differ for that reason alone. When nothing else went wrong and
 * nothing of the take was left behind, a second time tells the two apart, because
 * a fault comes back.
 */
export const deservesAnotherTry = ({ checks, before, after, retake }) => {
  const failed = checks.filter(({ ok }) => !ok);
  return failed.length > 0 && failed.every(({ numbers }) => numbers) && Boolean(before && after && retake) && !leftBehind(before, after, retake).length;
};

/** While the demo restarts, its open pages are refused and reload. That is how a retake works. */
export const isRestartNoise = ({ restarting, text }) => restarting
  && /\b(409|502|503|504)\b|demo was started again|Failed to fetch|Load failed|NetworkError|net::ERR_|WebSocket|dynamically imported module|aborted/i.test(text);

const cell = (text) => String(text ?? '').replace(/\s+/g, ' ').replaceAll('|', '\\|');
const spent = (seconds) => `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;

/** The report for people: what failed first, then each scene with its numbers. */
export function reportText({ url, version, startedAt, seconds, scenes }) {
  const failed = scenes.filter(({ passed }) => !passed);
  const lines = [
    '# Rehearsal of the demo', '',
    `${failed.length ? `**${failed.length} of ${scenes.length} scenes failed.**` : `**All ${scenes.length} scenes passed.**`} ${url}, version ${version}, ${startedAt}, ${spent(seconds)}.`, '',
    '| Scene | Result | Time |', '|---|---|---|',
    ...scenes.map(({ name, passed, reasons, seconds: took }) => `| ${cell(name)} | ${passed ? 'passed' : `FAILED: ${cell(reasons.join('; '))}`} | ${spent(took)} |`),
  ];
  for (const scene of scenes) {
    lines.push('', `## ${scene.name}`, '');
    if (scene.ends) lines.push(`Promised: ${scene.ends}`, '');
    for (const { what, ok, detail } of scene.checks) lines.push(`- ${ok ? 'yes' : '**NO**'}: ${what}${detail ? ` (${detail})` : ''}`);
    if (scene.firstTime) lines.push('', `Played twice. The first time, only these numbers differed: ${scene.firstTime.join('; ')}. The demo's own day goes on, so it was played again; a fault would come back.`);
    const rows = Object.entries(scene.before ?? {}).flatMap(([id, { name, values }]) => Object.entries(values)
      .map(([what, value]) => [name, what, value, scene.after?.[id]?.values[what] ?? '?', scene.retake?.[id]?.values[what] ?? '?']));
    if (rows.length) lines.push('', '| Who | What | Before | After | Set again |', '|---|---|---|---|---|', ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`));
    if (scene.errors.length) lines.push('', 'Errors in the pages:', '', ...scene.errors.map(({ window, text, times }) => `- ${window}: ${cell(text)}${times > 1 ? ` (${times} times)` : ''}`));
    if (scene.restartErrors) lines.push('', `${scene.restartErrors} errors of pages that were being reloaded are left out.`);
  }
  return `${lines.join('\n')}\n`;
}

/** Everything the scenes can change, read from the station. */
async function readHousehold(api) {
  const { date } = await api('health/day');
  const [{ kids }, { items }, { food }, { races }, { sessions: workouts }, { attempts }, { items: [next] }, ...schools] = await Promise.all([
    api('admin/economy/overview'), api(`health/day?date=${date}`), api(`health/budget?date=${date}`), api(`fitness/cycle-races?date=${date}`), api(`fitness/sessions?date=${date}`),
    api('piano/users/robin/attempts?limit=5000'), api('queue/program/slow-seasons'),
    ...['robin', 'mickey'].map((id) => api(`school/lifecycle/learners/${id}/sessions`)),
  ]);
  const passed = ({ sessions }) => sessions.filter(({ outcome }) => outcome?.result === 'passed').length;
  const ridden = (id) => races.filter(({ participants }) => participants[id]).length;
  const coins = Object.fromEntries(kids.map(({ person, name, exact }) => [person, { name, values: { ...exact } }]));
  Object.assign(coins.robin.values, { piano: attempts.length, lessons: passed(schools[0]), races: ridden('robin') });
  Object.assign(coins.mickey.values, { lessons: passed(schools[1]) });
  return {
    day: date,
    household: {
      ...coins,
      olive: { name: 'Olive Oyl', values: { foods: items.length, calories: food } },
      popeye: { name: 'Popeye', values: { races: ridden('popeye') } },
      household: { name: 'The household', values: { races: races.length, workouts: workouts.length, 'next episode': parseInt(next.title, 10), 'seconds of it seen': Math.round(next.resumePosition ?? 0) } },
    },
  };
}

/** What failed, and for a browser step also what it was waiting for. */
const reasonOf = ({ message }) => {
  const [first, ...steps] = stripVTControlCharacters(message).split('\n');
  const step = steps.find((line) => /waiting for /.test(line))?.replace(/^[\s-]+/, '');
  return first.includes('waiting for ') || !step ? first : `${first} ${step}`;
};

async function until(test, seconds, otherwise) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await Promise.resolve().then(test).catch(() => null);
    if (found) return found;
    if (Date.now() > end) throw new Error(otherwise);
    await delay(400);
  }
}

/** One browser at the demo, signed in as the head of the household, with the Director's page open. */
async function openStage(options) {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try { return await signIn(browser, options); } catch (error) { await browser.close(); throw error; }
}

async function signIn(browser, { url, password, say }) {
  const context = await browser.newContext({ baseURL: url, viewport: { width: 1280, height: 900 }, permissions: ['microphone'] });
  const stage = { errors: [], restarting: false, browser, windows: new Set() };
  context.on('page', (page) => {
    stage.windows.add(page);
    page.on('close', () => stage.windows.delete(page));
    const note = (kind) => (text) => stage.errors.push({ window: new URL(page.url()).pathname, kind, text: text.slice(0, 300), restarting: stage.restarting });
    page.on('pageerror', (error) => note('page')(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') note('console')([message.text(), message.location().url?.replace(url, '')].filter(Boolean).join(' ')); });
  });
  const director = await context.newPage();
  await director.goto('/admin/director');
  await director.locator('input[type=password], .director').first().waitFor({ timeout: 60_000 });
  if (await director.locator('input[type=password]').count()) {
    await director.locator('input:not([type=password])').first().fill(HEAD);
    await director.locator('input[type=password]').fill(password);
    await director.keyboard.press('Enter');
    await director.waitForFunction(() => localStorage.getItem('ds_token'), null, { timeout: 30_000 }).catch(() => { throw new Refusal(`The station does not accept ${HEAD} with the password in ${PASSWORD}.`); });
    await director.goto('/admin/director');
  }
  await director.locator('.director').waitFor({ timeout: 60_000 });
  const token = await director.evaluate(() => localStorage.getItem('ds_token'));

  stage.director = director;
  stage.open = async (where) => { const page = await context.newPage(); await page.goto(where); return page; };
  stage.api = async (where, body) => {
    const response = await fetch(`${url}/api/v1/${where}`, {
      method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`The station answered ${response.status} to ${where}.`);
    return response.json();
  };
  /** The household once nothing arrives in it any more: after a start, the app still pays what is due. */
  stage.read = async () => {
    let last = null;
    return until(async () => {
      const now = await readHousehold(stage.api);
      const same = last && !compare(last.household, now.household).length;
      last = now;
      if (!same) await delay(6000);
      return same && now;
    }, 120, 'The household does not come to rest: its numbers go on changing.');
  };
  stage.close = async () => { if (stage.playing) await stage.api('admin/virtual-devices/stop', {}).catch(() => say('The devices could not be stopped.')); await browser.close(); };
  return stage;
}

/** Puts the demo at the scene's moment with the Director's buttons, and waits until it says Ready. */
async function setScene(stage, scene) {
  const { director, api } = stage;
  const card = director.locator('.director-scene', { hasText: scene.name });
  const again = card.getByRole('button', { name: 'Again from the top' });
  const { current, last: before } = await api('admin/director/status');
  const { played } = (await api('admin/virtual-devices/state')).scenes.find(({ id }) => id === scene.id);
  if (await again.isVisible()) await again.click();
  else {
    // The demo is at this moment already, so the Director would only open the windows. A rehearsal wants a new household.
    if (current === scene.moment && !played) {
      const { title } = (await api('admin/director/moments')).moments.find(({ id }) => id === scene.moment);
      await director.getByRole('button', { name: `Do it again: ${title}` }).click();
      await restart(stage, before);
    }
    await director.getByRole('button', { name: `Set the scene: ${scene.name}` }).click();
  }
  await director.waitForTimeout(800);
  if (await director.getByRole('dialog').isVisible()) await restart(stage, before);
  await until(async () => await card.locator('.scene-ready').innerText({ timeout: 2000 }) === 'Ready', 120, 'The Director does not say Ready.')
    .catch(async ({ message }) => { throw new Error(`${message} ${(await card.innerText()).replace(/\s+/g, ' ').slice(0, 400)}`); });
  const status = await api('admin/director/status');
  if (status.current !== scene.moment) throw new Error(`The demo is at ${status.current}, not at ${scene.moment}.`);
  return card;
}

async function restart(stage, before) {
  stage.restarting = true;
  try {
    await stage.director.getByRole('dialog').getByRole('button').last().click();
    const last = await until(async () => { const { last: now } = await stage.api('admin/director/status'); return now.id !== before?.id && ['ready', 'off'].includes(now.state) && now; },
      SETTING_MINUTES * 60, `The demo did not start again within ${SETTING_MINUTES} minutes.`);
    if (last.state === 'off') throw new Error(`The demo was not started: ${last.reason}`);
    await stage.director.waitForTimeout(8000); // open pages reload when their next request is refused
  } finally { stage.restarting = false; }
}

/** One scene, played and set again. Never throws: what went wrong is in the result. */
async function rehearse(stage, scene, { out, say }) {
  const started = Date.now();
  const result = { id: scene.id, name: scene.name, ends: scene.ends, passed: false, reasons: [], checks: [], before: null, after: null, retake: null, errors: [] };
  const check = (what, ok, detail = '', numbers = undefined) => { result.checks.push({ what, ok: Boolean(ok), detail, numbers }); say(`  ${ok ? 'yes' : 'NO '} ${what}${detail ? ` (${detail})` : ''}`); };
  const actors = ACTORS[scene.id];
  stage.errors.length = 0;
  let windows = [];
  const folder = path.join(out, scene.id);
  mkdirSync(folder, { recursive: true });
  let pictures = 0;
  const picture = async (name) => {
    pictures += 1;
    const number = String(pictures).padStart(2, '0');
    for (const [index, page] of [stage.director, ...windows].entries()) {
      const who = index ? scene.pages[index - 1].on.toLowerCase().replace(/[^a-z]+/g, '-') : 'director';
      await page.screenshot({ path: path.join(folder, `${number}-${name}-${who}.png`), timeout: 15_000 }).catch(() => {});
    }
  };
  const attempt = async (what, run) => { try { return await run(); } catch (error) { check(what, false, reasonOf(error)); return null; } };

  const card = await attempt('the scene is set', () => setScene(stage, scene));
  if (card) {
    await attempt('the scene is played to its end', async () => {
      if (!actors || actors.cues.length !== scene.cues.length) throw new Error(`Nobody has learned this scene: ${scene.cues.length} steps, ${actors?.cues.length ?? 'no'} in rehearse-demo-actors.mjs.`);
      const named = await Promise.all([...stage.windows].map(async (page) => [await page.evaluate(() => window.name), page]));
      windows = scene.pages.map(({ on }, index) => {
        const page = named.find(([name]) => name === `scene-${scene.id}-${index}`)?.[1];
        if (!page) throw new Error(`The window did not open: ${on}`);
        return page;
      });
      const { day, household } = await stage.read();
      result.before = household;
      const help = {
        windows, day, check, memory: {}, api: stage.api, open: stage.open, look: picture,
        until: async (what, test, seconds) => { const found = await until(test, seconds, `not seen within ${seconds} seconds: ${what}`); check(what, true); return found; },
      };
      await picture('ready');
      stage.playing = true;
      await card.getByRole('button', { name: 'Begin' }).click();
      for (const [index, cue] of scene.cues.entries()) {
        const step = `step ${index + 1}, ${cue.press}`;
        const during = async (run) => { try { await run?.(help); } catch (error) { await picture(`step-${index + 1}-failed`); throw new Error(`${step}: ${reasonOf(error)}`); } };
        await during(actors.cues[index].act);
        await picture(`step-${index + 1}-before`);
        await during(async () => {
          await card.getByRole('button', { name: `Next: ${cue.press}` }).click();
          const refused = card.getByRole('alert');
          await until(async () => await refused.isVisible() || !await card.getByRole('button', { name: `Next: ${cue.press}` }).isVisible(), 15, 'the Director does not go on');
          if (await refused.isVisible()) throw new Error(`the station refuses: ${(await refused.innerText()).trim()}`);
        });
        await during(actors.cues[index].see);
        await picture(`step-${index + 1}-after`);
      }
      await actors.ends?.(help);
    });
    if (result.before) await attempt('the household can be read after the scene', async () => {
      result.after = (await stage.read()).household;
      const wrong = compare(result.before, result.after, actors.changes);
      check('only what the scene promises has changed', !wrong.length, wrong.join('; '), true);
      await picture('end');
    });
  }
  const errors = stage.errors.splice(0);
  if (result.before) await attempt('the scene can be set again', async () => {
    await setScene(stage, scene);
    result.retake = (await stage.read()).household;
    const wrong = compare(result.before, result.retake);
    check('set again, everything is as it was', !wrong.length, wrong.join('; '), true);
    await picture('set-again');
  });
  errors.push(...stage.errors.splice(0));
  for (const page of [...stage.windows]) if (page !== stage.director) await page.close().catch(() => {});

  result.restartErrors = errors.filter(isRestartNoise).length;
  for (const { window, kind, text } of errors.filter((error) => !isRestartNoise(error))) {
    const same = result.errors.find((each) => each.window === window && each.text === text);
    if (same) same.times += 1; else result.errors.push({ window, kind, text, times: 1 });
  }
  const broken = result.errors.filter(({ kind }) => kind === 'page');
  check('no page breaks', !broken.length, broken.map(({ window, text }) => `${window}: ${text}`).join('; '));
  result.reasons = result.checks.filter(({ ok }) => !ok).map(({ what, detail }) => `${what}${detail ? `: ${detail}` : ''}`);
  result.passed = !result.reasons.length;
  result.seconds = Math.round((Date.now() - started) / 1000);
  return result;
}

/** A scene nobody can play is a failure, with its reason. */
export const cannotPlay = (id, reason) => ({ id, name: id, passed: false, reasons: [reason], checks: [{ what: 'the scene can be played', ok: false, detail: reason }], errors: [], seconds: 0 });

export async function main(argv, { env = process.env, say = console.log } = {}) {
  const { values } = parseArgs({ args: argv, options: { url: { type: 'string' }, scene: { type: 'string' }, out: { type: 'string' } } });
  const url = await demoAt(values.url);
  if (!env[PASSWORD]) throw new Refusal(`Put the password of ${HEAD} in ${PASSWORD}.`);
  const started = new Date();
  const out = path.resolve(values.out ?? path.join(os.tmpdir(), `demo-rehearsal-${started.toISOString().slice(0, 19).replace(/[-:]/g, '')}`));
  mkdirSync(out, { recursive: true });
  const version = await fetch(`${url}/build.txt`).then((response) => response.text()).then((text) => text.match(/commit\/([0-9a-f]{7,40})/)?.[1].slice(0, 10) ?? 'unknown');
  const scenes = [];
  const save = () => {
    const report = { url, version, startedAt: started.toISOString(), seconds: Math.round((Date.now() - started) / 1000), passed: scenes.length > 0 && scenes.every(({ passed }) => passed), scenes };
    writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(path.join(out, 'report.md'), reportText(report));
    return report.passed;
  };

  const stage = await openStage({ url, password: env[PASSWORD], say });
  const interrupted = async () => { say('Stopping.'); await stage.close().catch(() => {}); process.exit(1); };
  process.once('SIGINT', interrupted).once('SIGTERM', interrupted);
  try {
    const { scenes: offered, running } = await stage.api('admin/virtual-devices/state');
    const playing = running.find(({ scene }) => scene);
    if (playing) throw new Refusal(`Somebody is playing a scene now: ${playing.label}. Press Stop on the Director's page first, if nobody is.`);
    // Also what somebody has learned and the station does not offer: it leaves out a scene it cannot use.
    const wanted = values.scene ? [values.scene] : [...new Set([...offered.map(({ id }) => id), ...Object.keys(ACTORS)])];
    for (const id of wanted) {
      say(`\n${id}`);
      const scene = offered.find((each) => each.id === id);
      const play = () => (scene ? demoAt(url).then(() => rehearse(stage, scene, { out, say }), (error) => cannotPlay(id, error.message))
        : cannotPlay(id, 'The station does not offer this scene.'));
      let result = await play();
      if (deservesAnotherTry(result)) {
        say('  Only numbers differ, and the demo\'s own day goes on. Once more.');
        const { reasons: firstTime, seconds } = result;
        result = await play();
        Object.assign(result, { firstTime, seconds: result.seconds + seconds });
      }
      scenes.push(result);
      say(result.passed ? '  passed' : `  FAILED: ${result.reasons.join('; ')}`);
      save();
    }
  } finally {
    process.off('SIGINT', interrupted).off('SIGTERM', interrupted);
    await stage.close();
  }
  say(`\n${path.join(out, 'report.md')}`);
  return save();
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((passed) => { if (!passed) process.exitCode = 1; }, (error) => {
    console.error(error instanceof Refusal || error.code?.startsWith?.('ERR_PARSE_ARGS') ? error.message : error);
    process.exitCode = 1;
  });
}
