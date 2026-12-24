/** A small demo household with a prepared successor, and everything in a household written relative to its start. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { announce, newRetake, openDemo } from '../../tools/config/demo/retakeFolder.mjs';

export const MARKER = 'dayside-demo-seed-v1\n';

export function put(root, files) {
  for (const [name, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), typeof value === 'string' ? value : yaml.dump(value));
  }
}
export const readText = (...file) => fs.readFileSync(path.join(...file), 'utf8');
export const read = (...file) => yaml.load(readText(...file), { schema: yaml.JSON_SCHEMA });

/** What an old and a new household look like in the small. `only-old` and `only-new` are each in one of them. */
const household = (which) => ({
  'demo-seed.marker': MARKER,
  'household/household.yml': { head: 'olive', which },
  'household/notes.yml': { which },
  'users/olive/account/login.yml': which === 'old' ? { password_hash: 'olive-hash', last_login: 'then', invite_token: 'open' } : { password_hash: null },
  'users/popeye/account/login.yml': which === 'old' ? { password_hash: 'visitor-hash' } : { password_hash: null },
  'system/config/auth.yml': { jwt: { secret: `${which}-secret` } },
  'system/config/system.yml': { timezone: 'America/New_York', which },
  [`only-${which}/file.yml`]: { which },
});

export function smallDemo() {
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'demo-retake-')));
  const dataDir = path.join(work, 'data');
  const runDir = path.join(work, 'run');
  fs.mkdirSync(runDir);
  put(dataDir, household('old'));
  put(dataDir, { 'system/state/auth-sessions.yml': { sessions: [{ id: 'a', username: 'olive' }, { id: 'b', username: 'popeye' }] } });
  const demo = openDemo(dataDir);
  return {
    work, dataDir, runDir, demo,
    prepare(id = '20270216T221200-00000001', at = Date.now()) {
      const retake = newRetake(demo, { id, moment: 'ordinary-day' });
      put(retake.household, household('new'));
      announce(demo, id, at);
      return retake;
    },
    /** Which household is in place: 'old', 'new', or 'mixed'. */
    inPlace() {
      const names = fs.readdirSync(dataDir).filter((name) => name.startsWith('only-'));
      const marks = new Set([...names.map((name) => name.slice(5)), ...['household/household.yml', 'household/notes.yml', 'system/config/system.yml'].map((name) => {
        try { return read(dataDir, name).which; } catch { return 'missing'; }
      })]);
      return marks.size === 1 ? [...marks][0] : 'mixed';
    },
    dispose: () => fs.rmSync(work, { recursive: true, force: true }),
  };
}

const DAY = 86_400_000;
const dayIn = (timeZone, at) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(at);
const numberOf = (day) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY);

const DATE = /(20\d\d)-?([01]\d)-?([0-3]\d)/;
/** Files that differ only in their numbers and dates belong together, such as one file a day. */
const seriesOf = (file) => file.replace(/\d+/g, '#');

/**
 * Every value in a household as one line of text. Times become local wall-clock times. `lines` holds
 * the real dates, each with its file and the day of the record it belongs to; `relative` counts dates
 * from the day of the start.
 */
export function describeHousehold(folder, now, timeZone) {
  const today = numberOf(dayIn(timeZone, now));
  const wall = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' });
  const dayOf = (text) => { const found = DATE.exec(text); const day = found && numberOf(found.slice(1).join('-')); return Number.isInteger(day) ? day : null; };
  const relative = (text) => text.replace(new RegExp(DATE, 'g'), (found) => (dayOf(found) === null ? found : `<${dayOf(found) - today}>`));
  const written = (value) => {
    if (typeof value === 'number' && value > 1.6e12 && value < 2e12) return wall.format(value);
    if (typeof value === 'number' && value > 1.6e9 && value < 2e9) return wall.format(value * 1000);
    if (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value)) return wall.format(new Date(value));
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  };
  const isGroup = (value) => value && typeof value === 'object' && Object.keys(value).length > 0;
  const lines = new Map();
  const days = {};
  for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    const file = path.relative(folder, full);
    const range = days[seriesOf(file)] ??= { first: Infinity, last: -Infinity };
    const reach = (day) => { if (day !== null) { range.first = Math.min(range.first, day); range.last = Math.max(range.last, day); } };
    const walk = (value, place, record) => {
      if (!isGroup(value)) { lines.set(`${file}|${place}=${written(value)}`, { file, day: record }); return; }
      const own = Array.isArray(value) ? null : Object.values(value).filter((each) => !isGroup(each)).map((each) => dayOf(written(each))).find((day) => day !== null);
      for (const [key, each] of Object.entries(value)) {
        const day = (Array.isArray(value) ? null : dayOf(key)) ?? own ?? record;
        reach(day);
        walk(each, `${place}/${Array.isArray(value) ? '*' : key}`, day);
      }
    };
    walk(/\.(yml|json)$/.test(file) ? read(full) : fs.readFileSync(full, 'base64'), '', dayOf(file));
  }
  return { lines, days, relative, relatives: new Set([...lines.keys()].map(relative)) };
}

/**
 * What is in `one` and neither at the same date nor at the same distance from the start in `other`.
 * A record from before the first or after the last day that `other` has in such files is a day that
 * has dropped out of, or come into, the weeks the demo covers, and is not listed.
 */
export const unexplained = (one, other) => [...one.lines].filter(([line, { file, day }]) => {
  const range = other.days[seriesOf(file)];
  return !other.lines.has(line) && !other.relatives.has(one.relative(line)) && !(range && day !== null && (day < range.first || day > range.last));
}).map(([line, { file }]) => ({ line, file: one.relative(file) }));
