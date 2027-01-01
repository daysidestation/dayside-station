/** What the server makes of the record a start leaves behind. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { currentDemoMoment, playedScenes, readDemoStart, saveDemoStart } from '../../../__backend/src/0_system/utils/demoStart.mjs';

let dataDir; let child;
const RETAKE = '20270216T221200-00000001';
const record = { id: 'one', moment: 'saturday-jobs', title: 'Saturday jobs', startedAt: '2027-02-16T22:12:00.000Z', step: 'making' };
const put = (name, value) => { const file = path.join(dataDir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const stateOf = (change) => { saveDemoStart(dataDir, { ...record, ...change }); return readDemoStart(dataDir); };
/** A process that looks like the given command and does nothing. */
async function pretend(...words) {
  put('tools/config/demo-moments.mjs', 'console.log(1); setInterval(() => {}, 1000);');
  child = spawn(process.execPath, [path.join(dataDir, 'tools/config/demo-moments.mjs'), ...words]);
  await new Promise((resolve) => child.stdout.once('data', resolve));
  return child.pid;
}
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-start-')); fs.mkdirSync(path.join(dataDir, '.demo-retake')); });
afterEach(() => { child?.kill('SIGKILL'); child = null; fs.rmSync(dataDir, { recursive: true, force: true }); });

const history = 'system/demo-seed/played-scenes.json';
it('preserves earlier scene IDs across restarts and independent additions', () => {
  put(history, ['retired']);
  const first = playedScenes(dataDir);
  const second = playedScenes(dataDir);
  first.add('one');
  second.add('two');
  second.add('two');
  expect(playedScenes(dataDir).has('one')).toBe(true);
  expect(JSON.parse(fs.readFileSync(path.join(dataDir, history), 'utf8'))).toEqual(['retired', 'one', 'two']);
});

it('refuses to replace damaged scene history and can retry once repaired', () => {
  const scenes = playedScenes(dataDir);
  for (const raw of ['{', 'true', 'null', '"string"', '{}', '[1]']) {
    put(history, raw);
    expect(() => scenes.add('new')).toThrow();
    expect(scenes.has('new')).toBe(false);
    expect(playedScenes(dataDir).has('new')).toBe(false);
    expect(fs.readFileSync(path.join(dataDir, history), 'utf8')).toBe(raw);
  }
  put(history, ['older']);
  scenes.add('new');
  expect(playedScenes(dataDir).has('older')).toBe(true);
  expect(playedScenes(dataDir).has('new')).toBe(true);
});

it('does not remember a scene when storage failed', () => {
  const scenes = playedScenes(dataDir);
  const blocked = path.dirname(path.join(dataDir, history));
  put('system/demo-seed', 'blocked');
  expect(() => scenes.add('one')).toThrow();
  expect(scenes.has('one')).toBe(false);
  fs.unlinkSync(blocked);
  scenes.add('one');
  expect(playedScenes(dataDir).has('one')).toBe(true);
});

it('has nothing to tell before the first start, or from a file it cannot read', () => {
  expect(readDemoStart(dataDir)).toBeNull();
  put('.demo-retake/last-start.json', '{');
  expect(readDemoStart(dataDir)).toBeNull();
  expect(currentDemoMoment(dataDir)).toBeNull();
  put('system/demo-seed/moment.json', { moment: 'saturday-jobs' });
  expect(currentDemoMoment(dataDir)).toBe('saturday-jobs');
});

it('runs only while its own command runs', async () => {
  const pid = await pretend('start', 'saturday-jobs');
  expect(stateOf({ pid })).toMatchObject({ state: 'making' });
  expect(stateOf({ pid, step: 'restarting', retake: RETAKE })).toMatchObject({ state: 'restarting' });
  child.kill('SIGKILL');
  await expect.poll(() => readDemoStart(dataDir).state).toBe('off');
  // The number now belongs to another program: after the container restarts, numbers begin again.
  for (const other of [process.pid, await pretend('refresh'), undefined]) expect(stateOf({ pid: other })).toMatchObject({ state: 'off', reason: 'The start was stopped before it was finished.' });
});

it('is ready once the household has moved in, whatever became of the command', () => {
  const change = { step: 'restarting', retake: RETAKE, next: 'Prepare 2 silver.' };
  put('.demo-retake/swap.json', { id: RETAKE });
  expect(stateOf(change)).toMatchObject({ state: 'off', reason: expect.stringMatching(/still moves in/) });
  fs.renameSync(path.join(dataDir, '.demo-retake/swap.json'), path.join(dataDir, '.demo-retake/other.json'));
  put(`.demo-retake/${RETAKE}/done.json`, {});
  expect(stateOf(change)).toMatchObject({ state: 'ready', next: 'Prepare 2 silver.' });
  expect(stateOf({ ...change, step: 'off', reason: 'The server did not come back in time.' })).toMatchObject({ state: 'ready' });
});

it('gives the reason of a start that was called off', () => {
  expect(stateOf({ step: 'off', reason: 'It needs ffmpeg.', endedAt: 'then' })).toMatchObject({ state: 'off', reason: 'It needs ffmpeg.', endedAt: 'then' });
});
