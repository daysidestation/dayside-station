/**
 * Runs a test on the real devices, through the station. A test file says which devices it works and what has to happen:
 *
 *   export const devices = ['tablet'];          // or settings => ['tablet', settings.piano]
 *   export default async ({ screen, browser, step }) => { … };
 *
 * `screen(id)` is a device: touch, key, type, notes, open, sees, gone, page, command. `browser()` is a page of the
 * station on this computer, with a made-up camera and microphone that beeps. `step(words, work)` is one line of the
 * answer. `settings` is what `--set` gave: names of people and devices belong there, not in the file. What fails leaves a picture of every device and browser in the output folder.
 *
 * Each screen that can is held for the length of the test, so no home or lock screen comes over the page.
 *
 * Nothing is touched before every device has said that nobody is using it, unless `interrupt` is given.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Longer than any test. It ends with the test, or by itself if the test is killed. */
const HOLD_SECONDS = 1_800;

const pause = ms => new Promise(done => setTimeout(done, ms));

/** Asks again until it is so. The last answer is in the error. */
export async function until(ask, { within = 20_000, every = 700, what = 'it', clock = Date, wait = pause } = {}) {
  const end = clock.now() + within;
  let last;
  for (;;) {
    try { last = await ask(); if (last) return last; } catch (error) { if (error.final) throw error; last = error.message; }
    if (clock.now() >= end) throw new Error(`Waited ${Math.round(within / 1000)} s for ${what}${typeof last === 'string' ? `. Last: ${last}` : ''}`);
    await wait(every);
  }
}

export function createScreen({ id, send, interrupt = false }) {
  const command = (action, params) => send(id, action, { params, interrupt });
  const says = words => (words instanceof RegExp ? text => words.test(text) : text => text.toLowerCase().includes(String(words).toLowerCase()));
  const page = has => command('page', has ? { has } : {});
  const on = async words => { const now = await page(); return says(words)([now.text, ...now.controls.map(row => row.name)].join('\n')); };
  return { id, command, page,
    /** Waits until the thing can be pressed, then presses it once. */
    touch: (name, { within = 15_000, ...more } = {}) => until(() => command('touch', { ...(typeof name === 'string' ? { name } : name), ...more }).catch(error => {
      // Only a touch that had nothing to land on is tried again: any other may have happened.
      throw /^(Nothing on the page|It is on the page, but|Something lies over|It cannot be brought)/.test(error.cause ?? '') ? new Error(error.cause) : Object.assign(error, { final: true });
    }), { within, what: `${typeof name === 'string' ? `"${name}"` : JSON.stringify(name)} on ${id}` }),
    key: key => command('key', { key }), type: text => command('key', { text }),
    notes: notes => command('notes', { notes }), /** `{ test: true }`: the page does not stop at the household's rules about games. */
    open: (path, { test = false } = {}) => command('open', { path, ...(test && { test }) }),
    sees: (words, options) => until(() => on(words), { what: `${words} on ${id}`, ...options }),
    /** Waits for something only a selector can name. */
    shows: (css, options) => until(async () => (await page(css)).has.length > 0, { what: `${css} on ${id}`, ...options }),
    gone: (words, options) => until(async () => !await on(words), { what: `${words} to leave ${id}`, ...options }) };
}

export async function runDeviceTest({ file, send, read, browser, out, settings = {}, interrupt = false, say = () => {}, load = path => import(pathToFileURL(resolve(path)).href), write = writeFileSync, makeDir = path => mkdirSync(path, { recursive: true }) }) {
  const { default: test, devices: wanted } = await load(file);
  const devices = typeof wanted === 'function' ? wanted(settings) : wanted;
  if (typeof test !== 'function' || !Array.isArray(devices) || !devices.length) throw new Error('A test file exports `devices` and a default function.');
  const steps = [], browsers = [], undo = [], before = {};
  const step = async (name, work) => {
    const startedAt = Date.now();
    try {
      const value = await work();
      steps.push({ step: name, ok: true, ms: Date.now() - startedAt }); say(`ok    ${name}`);
      return value;
    } catch (error) {
      steps.push({ step: name, ok: false, ms: Date.now() - startedAt, error: error.cause && typeof error.cause === 'string' ? error.cause : error.message }); say(`FAIL  ${name}: ${error.message}`);
      throw Object.assign(error, { told: true });
    }
  };
  const pictures = [];
  const picture = async name => {
    makeDir(out);
    for (const id of devices) {
      try { const { type, data } = await send(id, 'screenshot', {}); const path = `${out}/${name}-${id}.${type.split('/')[1]}`; write(path, Buffer.from(data, 'base64')); pictures.push(path); } catch { /* no picture of this one */ }
    }
    for (const [at, page] of browsers.entries()) {
      try { const path = `${out}/${name}-browser${at + 1}.png`; await page.screenshot({ path }); pictures.push(path); } catch { /* it is gone */ }
    }
  };
  let ok = false;
  try {
    for (const id of devices) before[id] = await read(id);
    for (const id of devices) {
      // A screen with no home of its own, or an older app, has no hold.
      try { await send(id, 'hold', { params: { seconds: HOLD_SECONDS }, interrupt }); undo.push(() => send(id, 'hold', { params: { seconds: 0 }, interrupt })); }
      catch (error) { if (error.answer?.state !== 'unsupported' && !/unsupported|unknown_route|does not take|cannot do/i.test(`${error.cause ?? ''} ${error.message}`)) throw error; }
    }
    await test({ screen: id => {
      if (!devices.includes(id)) throw new Error(`${id} is not in this test's devices`);
      return createScreen({ id, send, interrupt });
    }, browser: async path => { const page = await browser(path); browsers.push(page); return page; }, step, picture, until, settings, after: work => undo.unshift(work), before });
    ok = true;
  } catch (error) {
    if (!error.told) steps.push({ step: 'the test itself', ok: false, error: typeof error.cause === 'string' ? error.cause : error.message });
    await picture('failed');
  }
  for (const work of undo) {
    try { await work(); } catch (error) { ok = false; steps.push({ step: 'putting things back', ok: false, error: error.message }); }
  }
  for (const page of browsers) await page.close().catch(() => {});
  return { test: file, ok, devices, steps, pictures };
}
