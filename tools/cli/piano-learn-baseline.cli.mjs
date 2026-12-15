#!/usr/bin/env node
/**
 * Read-only baseline of children's piano Learn practice. Prints Markdown to stdout and writes nothing.
 *
 *   node tools/cli/piano-learn-baseline.cli.mjs [--data <dataDir>] [--tz America/Los_Angeles]
 *
 * Reads <data>/users/{id}/apps/piano/attempts/{utcDay}/*.yml. The data dir is --data, else
 * $DAYSIDE_BASE_PATH/data (env, then the repo .env).
 *
 * DEFINITIONS
 *  Take      An attempt with context.learnCoachTask and status `completed`, not voided or invalid.
 *            Passed = verdict.passed. Limit: the coach credits a step by the task's criteria (passedFor),
 *            Silver bars count clean runs, and most steps need 2 passes; one verdict.passed is none of those.
 *  Day       created_at in --tz (the folders are UTC days and are not used).
 *  Period    before 2026-12-01 / 2026-12-01 / from 2026-12-02 (coach rules changed on those days).
 *  Sitting   One learner's coach takes with no gap over 20 minutes (created_at to created_at). Other piano
 *            activity is not seen. A sitting belongs to the day of its first take.
 *  Unit      scoreId + passageId.
 *  Step      scoreId, range, parts, mode, tempoPercent (none in free mode), plus the tags coachTaskKey
 *            (shared/music/learnCoach.mjs) uses: rhythm, step-down, no-beat, warm-up, hands warm-up,
 *            memory, authored stage. A Silver check (assist `none`) is score, range and parts only.
 *            Unlike coachTaskKey, criteria and fingerprint are left out, so a rule change or a re-saved
 *            score does not make a new step. A range moved by a re-segmented score does.
 *  Drill     A take whose task has a `parent`. Drill identity = unit + step.
 *  Descent   A take of drill D whose previous take on that unit, same learner and day, is not D and is
 *            either D's parent step or shallower (lower depth). Climbing back from a deeper drill, repeats
 *            and same-depth moves (slower-beat siblings, back-chain) are not descents. A drill resumed as
 *            the unit's first take of a day is not one (a "0 descents" drill-day). Limit: the records do
 *            not say whether the coach sent the child or the child chose; picking another step in the unit
 *            and then resuming the drill counts as a new descent.
 *  After kth descent   The parent step passes after that descent and before the same drill's next one.
 *  Drill return        Per drill-day (learner, day, drill): the parent step passes later that day, after the
 *            first take of the drill. Grouped by that take's task.reason. A pass of the parent at another
 *            tempo or mode is not seen as the parent step.
 *  New step  The learner's first ever passed take of a non-drill step (warm-ups and reviews excluded),
 *            judged over all coach history. Limit: progress from before coach records looks new.
 *  Ending on a miss    The sitting's last take did not pass.
 *  Replay    A take of a step (drills included) already passed once (or twice) before, any day. Twice is the
 *            closer reading of "already earned". Warm-ups and reviews are never counted as replays. Limit:
 *            the records do not say the child chose it; Silver bars can ask for more than two passes.
 *  Key mashing         diagnostics.wrong_notes >= 2 * diagnostics.expected_notes (expected > 0).
 *  Rhythm    Takes with task.rhythm.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

export const SITTING_GAP_MS = 20 * 60 * 1000;
export const PERIODS = Object.freeze([['before', 'Before 2026-12-01'], ['dec01', '2026-12-01'], ['since', 'From 2026-12-02']]);
const ASSIGNED = new Set(['warm-up', 'hands-warm-up']);

export const localDay = (at, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
export const periodOf = (day) => (day < '2026-12-01' ? 'before' : day === '2026-12-01' ? 'dec01' : 'since');

export function stepId(task) {
  const parts = [...new Set(task.parts ?? [])].sort();
  const range = [task.range?.start, task.range?.end];
  if (task.assist === 'none') return JSON.stringify(['silver-check', task.scoreId, range, parts]);
  const tags = [
    task.rhythm && 'rhythm', task.stepDown && `step-down:${task.stepDown}`,
    ['no-beat', 'warm-up', 'hands-warm-up'].includes(task.reason) && task.reason,
    task.hideNotation === true && 'memory', task.authoredStage != null && `stage:${task.authoredSeries}:${task.authoredStage}`,
  ].filter(Boolean);
  return JSON.stringify([task.scoreId, range, parts, task.mode, task.mode === 'free' ? null : task.tempoPercent, ...tags]);
}
const unitId = (task) => JSON.stringify([task.scoreId, task.passageId]);
export const drillId = (task) => JSON.stringify([unitId(task), stepId(task)]);

export function toTake(attempt, tz) {
  const task = attempt?.context?.learnCoachTask;
  if (!task || attempt.status !== 'completed' || attempt.validity === 'invalid' || attempt.voided) return null;
  const at = new Date(attempt.created_at).getTime();
  if (!Number.isFinite(at)) return null;
  const day = localDay(at, tz);
  return {
    user: attempt.user_id, at, day, period: periodOf(day), task, passed: attempt.verdict?.passed === true,
    unit: unitId(task), step: stepId(task), depth: task.depth ?? 0,
    drill: task.parent ? drillId(task) : null, parentStep: task.parent ? stepId(task.parent) : null,
    expected: attempt.diagnostics?.expected_notes ?? 0, wrong: attempt.diagnostics?.wrong_notes ?? 0,
  };
}

const ordered = (takes) => [...takes].sort((a, b) => (a.user < b.user ? -1 : a.user > b.user ? 1 : a.at - b.at));
const grouped = (items, keyOf) => items.reduce((map, item) => {
  const key = keyOf(item);
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(item);
  return map;
}, new Map());
const unitDays = (takes) => grouped(ordered(takes), (t) => JSON.stringify([t.user, t.day, t.unit])).values();

export function splitSittings(takes) {
  const sittings = [];
  let current = null;
  let last = null;
  for (const take of ordered(takes)) {
    if (!current || current.user !== take.user || take.at - last > SITTING_GAP_MS) {
      current = { user: take.user, day: take.day, period: take.period, takes: [] };
      sittings.push(current);
    }
    current.takes.push(take);
    last = take.at;
  }
  return sittings;
}

export function descentStats(takes) {
  const rows = [];
  const byOrdinal = {};
  for (const list of unitDays(takes)) {
    for (const [id, own] of grouped(list.filter((t) => t.drill), (t) => t.drill)) {
      const { depth, parentStep, day, task } = own[0];
      const starts = list.flatMap((take, i) => {
        const prev = list[i - 1];
        return take.drill === id && prev && prev.drill !== id && (prev.step === parentStep || prev.depth < depth) ? [i] : [];
      });
      starts.forEach((start, n) => {
        const bucket = byOrdinal[n + 1] ??= { n: 0, parentPassed: 0 };
        bucket.n += 1;
        if (list.slice(start + 1, starts[n + 1] ?? list.length).some((t) => t.step === parentStep && t.passed)) bucket.parentPassed += 1;
      });
      rows.push({ day, unit: own[0].unit, drill: id, reason: task.reason ?? 'unknown', descents: starts.length });
    }
  }
  const distribution = {};
  for (const row of rows) distribution[row.descents] = (distribution[row.descents] ?? 0) + 1;
  return { rows, distribution, byOrdinal, threeOrMore: rows.filter((r) => r.descents >= 3).length };
}

export function drillReturns(takes) {
  const out = {};
  for (const list of unitDays(takes)) {
    const seen = new Set();
    list.forEach((take, i) => {
      if (!take.drill || seen.has(take.drill)) return;
      seen.add(take.drill);
      const bucket = out[take.task.reason ?? 'unknown'] ??= { n: 0, returned: 0 };
      bucket.n += 1;
      if (list.slice(i + 1).some((t) => t.step === take.parentStep && t.passed)) bucket.returned += 1;
    });
  }
  return out;
}

const historyKey = (take) => JSON.stringify([take.user, take.step]);
const assigned = (take) => take.task.review === true || ASSIGNED.has(take.task.reason);

/** Earlier passes of the same step by the same learner, for every take in `history`. */
function priorPasses(history) {
  const counts = new Map();
  const prior = new Map();
  for (const take of ordered(history)) {
    const key = historyKey(take);
    prior.set(take, counts.get(key) ?? 0);
    if (take.passed) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return prior;
}

export function newStepsPerSitting(sittings, history) {
  const first = new Set();
  const seen = new Set();
  for (const take of ordered(history)) {
    if (!take.passed || take.drill || assigned(take) || seen.has(historyKey(take))) continue;
    seen.add(historyKey(take));
    first.add(take);
  }
  return sittings.map((s) => ({ period: s.period, newSteps: s.takes.filter((t) => first.has(t)).length }));
}

export const endingOnMiss = (sittings) => ({ n: sittings.length, missed: sittings.filter((s) => !s.takes.at(-1).passed).length });

export function replayStats(takes, history) {
  const prior = priorPasses(history);
  const after = (count) => takes.filter((t) => !assigned(t) && prior.get(t) >= count).length;
  return { n: takes.length, afterOne: after(1), afterTwo: after(2) };
}

export const mashingStats = (takes) => ({ n: takes.length, mashed: takes.filter((t) => t.expected > 0 && t.wrong >= 2 * t.expected).length });
export function rhythmStats(takes) {
  const rhythm = takes.filter((t) => t.task.rhythm);
  return { n: rhythm.length, passed: rhythm.filter((t) => t.passed).length };
}

/** { [user]: { [period]: measures } }; history-based measures see every earlier take. */
export function measure(takes) {
  const result = {};
  for (const [user, own] of grouped(ordered(takes), (t) => t.user)) {
    const sittings = splitSittings(own);
    const fresh = newStepsPerSitting(sittings, own);
    result[user] = {};
    for (const [period] of PERIODS) {
      const slice = own.filter((t) => t.period === period);
      if (!slice.length) continue;
      const inPeriod = sittings.filter((s) => s.period === period);
      result[user][period] = {
        takes: slice.length, days: new Set(slice.map((t) => t.day)).size, passed: slice.filter((t) => t.passed).length,
        sittings: inPeriod.length, descents: descentStats(slice), returns: drillReturns(slice),
        newSteps: fresh.filter((s) => s.period === period).map((s) => s.newSteps),
        ending: endingOnMiss(inPeriod), replay: replayStats(slice, own), mashing: mashingStats(slice), rhythm: rhythmStats(slice),
      };
    }
  }
  return result;
}

const share = (part, whole) => (whole ? `${Math.round((100 * part) / whole)}% (${part}/${whole})` : '-');
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`), ''];
const median = (values) => {
  if (!values.length) return '-';
  const s = [...values].sort((a, b) => a - b);
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2;
};

export function renderMarkdown(result, { tz, unreadable = 0 } = {}) {
  const rows = Object.entries(result).flatMap(([user, periods]) => PERIODS.filter(([id]) => periods[id]).map(([id, label]) => ({ user, label, m: periods[id] })));
  const section = (title, head, cells) => [`## ${title}`, '', ...table(['Learner', 'Period', ...head], rows.map(({ user, label, m }) => [user, label, ...cells(m)]))];
  const at = (dist, test) => Object.entries(dist).filter(([k]) => test(Number(k))).reduce((sum, [, v]) => sum + v, 0);
  const lines = [
    '# Piano Learn practice baseline', '',
    `Days are ${tz}. Definitions and limits: header of tools/cli/piano-learn-baseline.cli.mjs. Unreadable files: ${unreadable}.`, '',
    ...section('Volume', ['Takes', 'Days', 'Sittings', 'Pass rate'], (m) => [m.takes, m.days, m.sittings, share(m.passed, m.takes)]),
    ...section('Bouncing: descents per drill per day', ['Drill-days', '0', '1', '2', '3', '4+', '3 or more'], (m) => {
      const d = m.descents.distribution;
      return [m.descents.rows.length, ...[0, 1, 2, 3].map((k) => d[k] ?? 0), at(d, (k) => k >= 4), share(m.descents.threeOrMore, m.descents.rows.length)];
    }),
    ...section('Parent step passed after the kth descent (before the next one)', ['1st', '2nd', '3rd', '4th or later'], (m) => {
      const o = m.descents.byOrdinal;
      const late = Object.entries(o).filter(([k]) => Number(k) >= 4).reduce((a, [, v]) => ({ n: a.n + v.n, parentPassed: a.parentPassed + v.parentPassed }), { n: 0, parentPassed: 0 });
      return [...[o[1], o[2], o[3], late].map((b) => share(b?.parentPassed ?? 0, b?.n ?? 0))];
    }),
    '## Drill return: parent step passed the same day', '',
    ...table(['Learner', 'Period', 'Reason', 'Returned'], rows.flatMap(({ user, label, m }) => {
      const all = Object.values(m.returns).reduce((a, v) => ({ n: a.n + v.n, returned: a.returned + v.returned }), { n: 0, returned: 0 });
      return [...Object.entries(m.returns).sort((a, b) => b[1].n - a[1].n), ...(all.n ? [['all', all]] : [])]
        .map(([reason, v]) => [user, label, reason, share(v.returned, v.n)]);
    })),
    ...section('New steps passed per sitting', ['Sittings', 'Mean', 'Median', 'Sittings with none'], (m) => [
      m.newSteps.length, m.newSteps.length ? (m.newSteps.reduce((a, b) => a + b, 0) / m.newSteps.length).toFixed(1) : '-',
      median(m.newSteps), share(m.newSteps.filter((n) => !n).length, m.newSteps.length)]),
    ...section('Ending on a miss', ['Sittings whose last take failed'], (m) => [share(m.ending.missed, m.ending.n)]),
    ...section('Replay of passed steps', ['Passed once or more before', 'Passed twice or more before'], (m) => [share(m.replay.afterOne, m.replay.n), share(m.replay.afterTwo, m.replay.n)]),
    ...section('Key mashing and rhythm', ['Mashed takes', 'Rhythm takes', 'Rhythm pass rate'], (m) => [share(m.mashing.mashed, m.mashing.n), m.rhythm.n, share(m.rhythm.passed, m.rhythm.n)]),
  ];
  return `${lines.join('\n')}\n`;
}

const subdirs = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []);

export function loadAttempts(dataDir) {
  const users = path.join(dataDir, 'users');
  if (!fs.existsSync(users)) throw new Error(`No users folder under ${dataDir}`);
  const attempts = [];
  let unreadable = 0;
  for (const user of subdirs(users)) {
    const root = path.join(users, user, 'apps', 'piano', 'attempts');
    for (const day of subdirs(root)) {
      for (const file of fs.readdirSync(path.join(root, day)).filter((f) => f.endsWith('.yml') && !f.startsWith('.'))) {
        try {
          const attempt = yaml.load(fs.readFileSync(path.join(root, day, file), 'utf8'));
          if (attempt) attempts.push({ ...attempt, user_id: attempt.user_id ?? user });
        } catch { unreadable += 1; }
      }
    }
  }
  return { attempts, unreadable };
}

export function resolveDataDir({ data, env = process.env, dotenv = '' } = {}) {
  if (data) return data;
  const base = env.DAYSIDE_BASE_PATH || dotenv.match(/^\s*DAYSIDE_BASE_PATH\s*=\s*["']?([^"'\r\n]+)/m)?.[1]?.trim();
  if (!base) throw new Error('Pass --data <dataDir> or set DAYSIDE_BASE_PATH');
  return path.join(base, 'data');
}

function main(argv) {
  const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.env');
  const tz = flag('--tz') ?? 'America/Los_Angeles';
  const dataDir = resolveDataDir({ data: flag('--data'), dotenv: fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '' });
  const { attempts, unreadable } = loadAttempts(dataDir);
  process.stdout.write(renderMarkdown(measure(attempts.map((a) => toTake(a, tz)).filter(Boolean)), { tz, unreadable }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
