#!/usr/bin/env node
/**
 * Puts the demo household at a named moment, as often as you like.
 *
 *   demo-moment list [--json]
 *   demo-moment start <id>
 *
 * A retake makes a whole new household beside the current one and checks it.
 * Only then does it stop the server. The supervisor starts the server again,
 * and `finish`, which runs just before it, moves the new household in. See
 * demo/retakeFolder.mjs for how that survives being stopped half way.
 *
 * The container itself uses `refresh` (every 15 minutes) and `finish`.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createRecordingGrantFile } from '../../__app_modules/wellness/recording/server/adapters/RecordingGrantFile.mjs';
import { createRecordingGrantStore } from '../../__app_modules/wellness/recording/server/application/RecordingGrantStore.mjs';
import { DEMO_MOMENT_FILE as MOMENT, saveDemoStart } from '../../__backend/src/0_system/utils/demoStart.mjs';
import { demoHouseholdId } from '../../__backend/src/0_system/config/demoHousehold.mjs';
import { createConfigService } from '../../__backend/src/0_system/config/index.mjs';
import { createSecretsProvider } from '../../__backend/src/1_adapters/secrets/createSecretsProvider.mjs';
import { PEOPLE } from './demo/household/people.mjs';
import { readMoments, storyOf } from './demo/moments.mjs';
import {
  REFRESH_LOCK, Refusal, announce, checkAccounts, finishRetake, giveId, holdLock, isPending, newRetake, openDemo, openMedia,
  readYaml, recordingRoots, runningProgram, stopProgram, tidy,
} from './demo/retakeFolder.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPERS = ['demo-finger-reader', 'demo-receipt-printer', 'demo-cameras', 'demo-mail-and-todos', 'demo-feed-server'].map((name) => `${name}.mjs`);

/** Make a part of the household with another program, or say why that program failed. */
export function run(command, args) {
  const { status, signal, error, stderr } = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (status === 0) return;
  // A stopped program cannot say so itself, and the warnings it gave before are not the reason.
  const said = (stderr ?? '').split('\n').filter((line) => !line.startsWith('[WARN]')).join('\n').trim();
  const why = [
    signal && `The program that makes it was stopped by ${signal}${signal === 'SIGKILL' ? ', which often means too little memory' : ''}.`,
    error?.message ?? said,
  ].filter(Boolean).join(' ');
  throw new Refusal(`The new household could not be made. ${why || `The program that makes it ended with code ${status}.`}`);
}
const dayIn = (timeZone, at) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(at);
const GENERATOR = ['--no-warnings', path.join(HERE, 'seed-demo-activity.mjs')];

/** Makes a moment's household in an empty folder and checks it. Gives what its story looks like. */
export async function makeHousehold({ moment, folder, mediaDir, template, now }) {
  run('bash', [path.join(HERE, 'demo/render.sh'), template, folder]);
  if (moment.start !== 'new-household') run(process.execPath, [...GENERATOR, '--start', moment.start, '--data-dir', folder, '--media-dir', mediaDir, '--now', now.toISOString()]);
  openDemo(folder); // the marker came along
  giveId(folder);

  const config = await createConfigService(folder, { secretsProviderFactory: createSecretsProvider });
  const missing = Object.values(PEOPLE).filter((id) => !config.getUserProfile(id));
  if (missing.length) throw new Refusal(`The new household lacks ${missing.join(', ')}.`);
  const today = dayIn(config.getTimezone(), now);
  const story = storyOf(moment, { dataDir: folder, mediaDir, today });
  if (!story.ready) throw new Refusal(`"${moment.title}" cannot be started now. ${story.otherwise}`);

  fs.mkdirSync(path.join(folder, path.dirname(MOMENT)), { recursive: true });
  fs.writeFileSync(path.join(folder, MOMENT), JSON.stringify({ moment: moment.id, start: moment.start }));
  return { ...story, today, isToday: (at) => dayIn(config.getTimezone(), at) === today };
}

/** Runs `change` while no recording can begin. Refuses during one, or when the record of them cannot be read. */
async function betweenRecordings(demo, change = () => {}) {
  const [root, ...others] = [...new Set(recordingRoots(demo))];
  if (!root) return change();
  if (others.length) throw new Refusal('The station names more than one recording folder.');
  // A configured folder may still be provisioning. Never treat a missing ledger as permission.
  try {
    if (fs.realpathSync(root).startsWith(demo.dataDir + path.sep)) throw new Refusal('The recording folder is inside the demo\'s data. Put it elsewhere, so that a retake cannot move it.');
    return await createRecordingGrantFile(root).exclusive(async ({ ledger }) => {
      const grants = createRecordingGrantStore({ read: () => ledger }).list();
      const open = grants.find(({ state }) => state !== 'ended');
      if (open) throw new Refusal(`A recording take is ${open.state}. End it and hand the room back first.`);
      try { return await change(); } catch (error) { throw Object.assign(error, { fromChange: true }); }
    });
  } catch (error) {
    if (error instanceof Refusal || error.fromChange) throw error;
    throw new Refusal(`The record of recording takes cannot be read (${error.message}), so a take may be running.`);
  }
}

async function start(id, options, say) {
  const moment = readMoments().find((each) => each.id === id);
  if (!moment) throw new Refusal(`There is no moment called "${id}". See: demo-moment list`);
  const demo = openDemo(options.dataDir);
  const lock = await holdLock(path.join(demo.room, 'retake.lock'));
  if (!lock) throw new Refusal('Another retake is running.');
  let record = { id: randomBytes(8).toString('hex'), pid: process.pid, moment: id, title: moment.title, startedAt: new Date().toISOString(), step: 'making' };
  const note = (change) => { record = { ...record, ...change }; saveDemoStart(demo.dataDir, record); };
  try {
    note();
    for (const program of moment.needs ?? []) {
      if (spawnSync(program, ['-version']).status !== 0) throw new Refusal(`"${moment.title}" needs ${program}, which is not installed.`);
    }
    if (isPending(demo)) throw new Refusal('The last retake is still being moved in.');
    checkAccounts(demo);
    const server = () => runningProgram(path.join(options.runDir, 'server.pid'), 'index.js');
    if (!server()) throw new Refusal('The server is not running yet. Try again in a moment.');
    await betweenRecordings(demo);
    tidy(demo);
    const mediaDir = openMedia(options.mediaDir, demo);

    say(`Making "${moment.title}". The demo stays up meanwhile.`);
    let retake; let story;
    for (let round = 0; round < 2 && !story?.isToday(new Date()); round += 1) { // again if midnight passed
      const now = options.now ? new Date(options.now) : new Date();
      retake = newRetake(demo, { id: `${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '')}-${randomBytes(4).toString('hex')}`, moment: id });
      story = await makeHousehold({ moment, folder: retake.household, mediaDir, template: options.template, now });
      if (options.now) break;
    }

    const next = [moment.next, story.hint].filter(Boolean).join(' ');
    say('It is ready. Restarting the server.');
    await betweenRecordings(demo, async () => {
      const old = server();
      if (!old) throw new Refusal('The server is restarting by itself. Try again in a moment.');
      note({ step: 'restarting', retake: retake.id, next });
      announce(demo, retake.id);
      // From here on the next start of the server decides, whatever happens to this command.
      await stopProgram(old, options.graceMs);
    });

    const until = Date.now() + options.waitMs;
    const wait = async (done) => { while (!await done()) { if (Date.now() > until) throw new Error('The server did not come back in time. See the container\'s log.'); await delay(300); } };
    await wait(() => !fs.existsSync(demo.note));
    if (!fs.existsSync(path.join(retake.folder, 'done.json'))) throw new Error('The retake was called off, and the demo is as it was. See the container\'s log.');
    await wait(async () => server() && fetch(options.url).then(({ ok }) => ok, () => false));
    note({ step: 'ready', endedAt: new Date().toISOString() });
    tidy(demo);
    say(`\n${moment.title}\n  Open  ${moment.open}\n  Next  ${next}\n\nPages that were open reload by themselves.`);
  } catch (error) {
    try { note({ step: 'off', reason: error.message.slice(0, 1000), endedAt: new Date().toISOString() }); } catch { /* the disk is full: the reason is still printed */ }
    throw error;
  } finally { await lock.release(); }
}

/** Brings today's activity up to date, except in a household that has only just moved in, and during a recording take. */
export async function refresh({ dataDir, mediaDir, serverRunning, now, seed }, say = console.log) {
  const demo = openDemo(dataDir);
  const lock = await holdLock(path.join(demo.room, REFRESH_LOCK));
  if (!lock) return;
  try {
    if (isPending(demo)) return;
    const expected = process.env.DEMO_EXPECTED_HOUSEHOLD_ID;
    if (expected !== undefined && demoHouseholdId(demo.dataDir) !== expected) {
      throw new Refusal('The demo household generation does not match the studio pin.');
    }
    const file = path.join(demo.dataDir, MOMENT);
    const story = fs.existsSync(file) ? readYaml(file).start : null;
    if (story === 'new-household') return;
    // Nothing may change by itself in front of a camera. The first refresh after the take catches up.
    try {
      await betweenRecordings(demo, () => {
        const { status } = spawnSync(process.execPath, [
          ...GENERATOR, ...(story ? ['--start', story] : []),
          '--data-dir', demo.dataDir, '--media-dir', mediaDir,
          ...(serverRunning ? ['--server-running'] : []),
          ...(now !== undefined ? ['--now', now] : []),
          ...(seed !== undefined ? ['--seed', seed] : []),
        ], { stdio: 'inherit' });
        if (status !== 0) process.exitCode = 1;
      });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      say(`Today's activity is left as it is. ${error.message}`);
    }
  } finally { await lock.release(); }
}

export async function main(argv, say = console.log) {
  const { values, positionals: [command, id] } = parseArgs({
    args: argv, allowPositionals: true, options: {
      'data-dir': { type: 'string', default: 'data' }, 'media-dir': { type: 'string', default: 'media' },
      'run-dir': { type: 'string', default: process.env.DEMO_RUN_DIR ?? '/tmp/demo-run' }, template: { type: 'string', default: 'demo-household' },
      url: { type: 'string', default: 'http://localhost:3111/' }, now: { type: 'string' }, seed: { type: 'string' },
      'grace-seconds': { type: 'string', default: '8' }, 'wait-seconds': { type: 'string', default: '300' }, 'server-running': { type: 'boolean', default: false }, json: { type: 'boolean', default: false },
    },
  });
  const options = {
    dataDir: values['data-dir'], mediaDir: values['media-dir'], runDir: values['run-dir'], template: values.template, url: values.url, now: values.now, seed: values.seed,
    graceMs: Number(values['grace-seconds']) * 1000, waitMs: Number(values['wait-seconds']) * 1000, serverRunning: values['server-running'],
  };
  if (command === 'list' && values.json) {
    say(JSON.stringify(readMoments().map(({ id: name, title, who, open, next }) => ({ id: name, title, who, open, next }))));
  } else if (command === 'list') {
    for (const moment of readMoments()) say(`${moment.id.padEnd(26)}${moment.title}`);
  } else if (command === 'start' && id) await start(id, options, say);
  else if (command === 'refresh') await refresh(options, say);
  else if (command === 'finish') {
    await finishRetake(options.dataDir, { runDir: options.runDir, helpers: HELPERS });
    giveId(openDemo(options.dataDir).dataDir); // a demo from before there were ids
  }
  else throw new Refusal('Use: demo-moment list, or demo-moment start <id>');
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Refusal ? error.message : error);
    process.exitCode = 1;
  });
}
