import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { load, dump } from 'js-yaml';
import request from 'supertest';
import { renderDemoHousehold } from './demoHousehold.mjs';
import { createMailAndTodos } from '../../tools/config/demo-mail-and-todos.mjs';
import { CHANGES_FILE, readJson } from '../../tools/config/demo/mailAndTodos.mjs';
import { seedFinance } from '../../tools/config/demo/finance.mjs';
import { seedFitness } from '../../tools/config/demo/fitness.mjs';
import { seedSchool } from '../../tools/config/demo/school.mjs';
import { seedPersonal, PEOPLE } from '../../tools/config/demo/personal.mjs';
import { seedDispatches } from '../../tools/config/demo/household/dispatches.mjs';
import { seedCoins } from '../../tools/config/demo/household/coins.mjs';
import { seedGames } from '../../tools/config/demo/games.mjs';
import { seedMedia } from '../../tools/config/demo/media.mjs';
import { wallClock } from '../../tools/config/demo/household/progress.mjs';
import { shiftDate } from '../../tools/config/demo/random.mjs';
import { YamlFinanceDatastore } from '../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.mjs';
import { YamlMediaProgressMemory } from '../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';

const timeZone = 'America/Los_Angeles';
const film = 'files:video/slow-films/Evening Tide.mp4';
const visitor = 'browser:visitor';
const owner = PEOPLE.organizer;
const log = 'household/fitness/log';
const plays = 'household/history/media-plays';

// Exercise the same lock, flags, child process and UTC coin cutoff as the studio.
// An empty search path omits optional encoders while Node runs by absolute path.
export function refreshStudio({ dataDir, mediaDir, work }, now) {
  const cli = fileURLToPath(new URL('../../tools/config/demo-moments.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [
    cli, 'refresh', '--data-dir', dataDir, '--media-dir', mediaDir, '--server-running',
    '--now', now, '--seed', 'dayside-demo-v1',
  ], { encoding: 'utf8', env: { PATH: work, HOME: work, TMPDIR: work } });
  assert.equal(run.status, 0, run.stderr);
  const read = name => load(fs.readFileSync(path.join(dataDir, 'household', name), 'utf8'));
  const journal = 'apps/economy/market/journal';
  const entries = fs.readdirSync(path.join(dataDir, 'household', journal)).sort().flatMap(file => read(journal + '/' + file));
  return {
    progress: read('apps/demo/household-progress.yml'),
    transactions: read('finance/2026-01-01/transactions.yml').transactions.map(row => row.id),
    rewards: entries.filter(row => row.meta?.legacy?.ruleId),
    entries: entries.map(row => row.id),
  };
}

export async function timeline(start = '2026-12-01T22:00:00-08:00', { rewards = false } = {}) {
  const home = renderDemoHousehold({ timeZone });
  const { dataDir, mediaDir, users, dispose } = home;
  const at = relative => path.join(dataDir, relative);
  const yaml = file => load(fs.readFileSync(file, 'utf8'));
  const files = dir => fs.readdirSync(at(dir), { recursive: true }).sort()
    .filter(name => name.endsWith('.yml') || name.endsWith('.jsonl')).map(name => path.join(at(dir), name));
  const workoutFiles = () => files(log).filter(file => /\/log\/\d{4}-\d\d-\d\d\/\d{14}\.yml$/.test(file));
  // As in demoMedia, a file is enough to mark the films installed. No encoding on each clock test.
  const films = path.join(mediaDir, 'video/slow-films');
  fs.mkdirSync(films, { recursive: true });
  for (const title of ['Evening Tide', 'Green Meadow', 'Moonrise']) fs.writeFileSync(path.join(films, title + '.mp4'), 'x');
  const store = new YamlFinanceDatastore({ configService: { getHouseholdPath: name => at('household/' + name) } });
  const memory = new YamlMediaProgressMemory({ basePath: at('household/media/memory') });
  const cards = () => yaml(at(`users/${owner}/apps/triage/queue.yml`)).cards.filter(card => card.kind === 'todo');
  const tasks = () => yaml(at(`users/${owner}/current/todoist.yml`)).tasks;
  const spot = async () => (await memory.findProgress(film, 'files'))?.spots?.[visitor];
  let now, today, edits;

  async function tick(iso) {
    now = new Date(iso);
    today = wallClock(now, timeZone).slice(0, 10);
    const options = { dataDir, today, now, timeZone, users, seed: 'dayside-demo-v1' };
    // Fitness can write sessions without making 396 exercise clips.
    for (const seed of [seedFinance, seedFitness, seedSchool, seedPersonal, seedDispatches, seedGames]) await seed(options);
    if (rewards) await seedCoins(options);
    await seedMedia({ ...options, mediaDir, ffmpeg: 'no-such-program' });
    if (edits) assert.equal((await spot())?.playhead, 217);
  }

  async function edit() {
    const id = cards()[0].ref.id;
    await request(createMailAndTodos({ dataDir, now: () => +now }))
      .post('/api/v1/tasks/' + id + '/close').set('Authorization', 'Bearer demo-' + owner).expect(200);
    const period = today.slice(0, 4) + '-01-01';
    const rows = store.getTransactions(period);
    const purchase = rows.at(-1);
    purchase.description = 'Visitor groceries';
    store.saveTransactions(period, rows);
    const workout = yaml(workoutFiles().at(-1));
    const sessionId = today.replaceAll('-', '') + '213000';
    workout.sessionId = sessionId;
    workout.metadata = {};
    workout.session = { id: sessionId, date: today, start: today + ' 21:30:00', end: today + ' 21:55:00', duration_seconds: 1500 };
    fs.writeFileSync(at(`${log}/${today}/${sessionId}.yml`), dump(workout), { flag: 'wx' });
    await memory.updateSpots(film, 'files', ({ spots }) => ({
      spots: { ...spots, [visitor]: { playhead: 217, duration: 360, percent: 60.3, lastPlayed: today + ' 21:59:00' } },
    }));
    edits = { id, period, transaction: purchase.id, sessionId };
    assert.deepEqual((await read()).manual, { completed: now.toISOString(), description: 'Visitor groceries', workout: sessionId, playhead: 217 });
  }

  async function read() {
    const seen = new Set();
    const active = new Set();
    const snapshot = { workouts: [], todos: [], transactions: [], plays: [], rewards: [], payments: [], manual: {},
      duplicates: 0, futureCompletions: 0, lastDay: '' };
    const cutoff = wallClock(now, timeZone);
    const earliest = shiftDate(today, -27);
    function record(family, source, id, when, feed) {
      assert.ok(id && when, source);
      const key = source + '/' + id;
      if (seen.has(key)) snapshot.duplicates++;
      seen.add(key);
      if (feed) snapshot[feed].push(key);
      const stamp = typeof when === 'string' && !when.includes('T') ? when : wallClock(new Date(when), timeZone);
      if (stamp > cutoff) snapshot.futureCompletions++;
      const day = stamp.slice(0, 10);
      if (day > snapshot.lastDay) snapshot.lastDay = day;
      if (day >= earliest && day <= today) active.add(family);
    }
    const workouts = workoutFiles().map(yaml);
    for (const row of workouts) record('wellness', 'household/fitness', row.sessionId, row.session.end, 'workouts');
    for (const row of tasks()) record('personal', owner + '/todoist', row.id, row.completed_at ?? row.added_at, 'todos');
    for (const row of cards()) record('personal', owner + '/triage', row.cardId, row.createdAt);
    const year = Number(today.slice(0, 4));
    for (const period of [year - 1, year]) {
      for (const row of store.getTransactions(period + '-01-01')) record('money', 'household/finance', row.id, row.date, 'transactions');
    }
    for (const row of store.getMortgageTransactions()) {
      record('money', 'household/mortgage', row.date, row.date);
      snapshot.payments.push(row.date);
    }
    const entries = rewards ? files('household/apps/economy/market/journal').flatMap(yaml) : [];
    for (const row of entries) {
      const reward = row.meta?.legacy;
      if (!reward?.ruleId) continue;
      // A weekly rule pays increments on one ref as its count grows. A chore pays once per ref.
      const action = [reward.ref, reward.currency ?? 'silver', reward.meta?.count].join('/');
      record('money', 'household/rewards', action, row.at, 'rewards');
    }
    if (rewards) {
      const approvals = yaml(at('household/apps/economy/market/state/approvals.yml'));
      snapshot.approved = Object.values(approvals).filter(row => row.kind === 'chore' && row.state === 'approved')
        .map(row => [row.id, row.currency, row.amount]).sort();
      const earned = entries.map(row => row.meta?.legacy).filter(row => row?.ruleId);
      // The journal also retains older payments after their approval records expire.
      snapshot.chorePayments = earned.filter(row => row.ruleId === 'chore' && Object.hasOwn(approvals, row.ref))
        .map(row => [row.ref, row.currency, row.delta]).sort();
      snapshot.rings = workouts.filter(row => row.participants.robin &&
        row.session.date >= '2026-11-02' && row.session.date <= '2026-11-08').map(row => row.summary.participants.robin.rings);
      snapshot.ringPayments = earned.filter(row => row.ref === 'earn:robin:rings:2026-11-02:on-time' && row.currency === 'silver')
        .map(row => [row.meta.count, row.delta]);
    }
    for (const row of files(plays).flatMap(yaml)) {
      record('media', row.deviceId, row.contentId + '/' + row.startedAt, row.startedAt, 'plays');
    }
    for (const row of files('household/donow/log').flatMap(yaml)) record('household', row.learnerId + '/donow', row.ref, row.at);
    for (const row of files('household/school/records/sessions').map(yaml)) {
      for (const event of row.events.filter(e => e.type === 'graded')) record('learning', 'school/' + row.sessionId, event.seq, event.at);
    }
    for (const file of files('household/gaming/journals')) {
      const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
      for (const event of lines.flatMap(line => line.events ?? [])) {
        if (event.event.type === 'game.completed') record('games', 'household/gaming', lines[0].header.session_id, event.recorded_at);
      }
    }
    if (edits) snapshot.manual = {
      completed: readJson(at(CHANGES_FILE))[owner]?.todos?.[edits.id]?.completed_at,
      description: store.getTransactions(edits.period).find(row => row.id === edits.transaction)?.description,
      workout: workouts.find(row => row.sessionId === edits.sessionId)?.session.id,
      playhead: (await spot())?.playhead,
    };
    for (const key of ['workouts', 'todos', 'transactions', 'plays', 'rewards', 'payments']) snapshot[key] = [...new Set(snapshot[key])].sort();
    return { ...snapshot, active: [...active].sort() };
  }

  async function interruptMedia(iso) {
    const folder = at(plays);
    fs.renameSync(folder, folder + '.backup');
    fs.writeFileSync(folder, 'unavailable');
    try { await assert.rejects(tick(iso), { code: 'EEXIST' }); }
    finally {
      fs.unlinkSync(folder);
      fs.renameSync(folder + '.backup', folder);
    }
  }
  try { await tick(start); } catch (error) { dispose(); throw error; }
  return { tick, read, edit, dispose, interruptMedia };
}
