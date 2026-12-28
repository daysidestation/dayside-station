/**
 * What the Devices page says, worked out from the registry's answer (GET /api/v1/fleet/devices). No React here.
 * Every device is in one section only, the first that fits: playing, needs a look, used today, then where it lives.
 */
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const USE_SLOT_MS = 15 * MINUTE;
/** A device that has only just gone missing may be restarting, or between checks. */
const MISSING_AFTER_MS = 60 * MINUTE;

export const TABS = [
  { id: 'all', label: 'All' }, { id: 'screen', label: 'Screens' }, { id: 'speaker', label: 'Speakers' },
  { id: 'board', label: 'Boards' }, { id: 'other', label: 'Other' },
];

const KINDS = {
  'shield-tv': 'screen', 'linux-pc': 'screen', 'android-tablet': 'screen', phone: 'screen',
  speaker: 'speaker', hub: 'speaker',
  relay: 'board', 'kitchen-relay': 'board', 'obd-relay': 'board', reader: 'board', display: 'board',
};
export const kindOf = device => KINDS[device.type] ?? 'other';

const sentence = text => text.charAt(0).toUpperCase() + text.slice(1);
const time = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const dayStart = at => new Date(at).setHours(0, 0, 0, 0);

/** "at 4:05 PM", "yesterday at 4:05 PM", "on August 23". */
export function when(at, now) {
  const then = new Date(at).getTime();
  const days = Math.round((dayStart(now) - dayStart(then)) / DAY);
  if (days <= 0) return `at ${time(then)}`;
  if (days === 1) return `yesterday at ${time(then)}`;
  return `on ${new Date(then).toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(days > 300 ? { year: 'numeric' } : {}) })}`;
}

/** The version it runs, as few characters as tell two builds apart. Empty for gear that runs nothing of ours. */
export function versionText({ software }) {
  if (software.state === 'none') return '';
  if (!software.build) return 'Version unknown';
  return software.build.version ?? software.build.id.slice(0, 10);
}

/** "A", "A and B", "A, B and C". */
export const joined = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** A kiosk's lock in a few words; null when it is no kiosk. */
export const LOCK_WORDS = { locked: 'Fully locked', 'not-locked': 'Not fully locked', 'unlocked-on-purpose': 'Unlocked for now',
  unknown: 'Lock not known', 'cannot-watch': 'Lock can\'t be watched', 'not-watched': 'Lock not watched' };

/** What is wrong with one device, worst first. `cause` groups devices that have the same trouble. */
function troubles(device, now) {
  const { connection, software, vitals, lock } = device;
  const found = [];
  if (lock?.state === 'not-locked') found.push({ cause: `lock:${device.id}`, text: 'isn\'t fully locked', note: lock.text ?? '' });
  if (lock?.state === 'cannot-watch') found.push({ cause: `lock:${device.id}`, text: 'can\'t say whether it is locked', note: lock.text ?? '' });
  if (connection.state === 'not-heard' && !(connection.lastSeenAt && now - Date.parse(connection.lastSeenAt) < MISSING_AFTER_MS)) {
    found.push({ cause: `missing:${device.id}`, ...(connection.lastSeenAt
      ? { text: `last heard from ${when(connection.lastSeenAt, now)}`, note: sentence(connection.detail) } : { text: 'is not answering', note: '' }) });
  }
  if (vitals.batteryPercent <= 15 && vitals.charging !== true) found.push({ cause: `battery:${device.id}`, text: `battery at ${vitals.batteryPercent}%`, note: 'Not charging' });
  if (vitals.throttled || vitals.temperatureC >= 85) found.push({ cause: `heat:${device.id}`, text: 'running too hot', note: vitals.temperatureC == null ? '' : `${Math.round(vitals.temperatureC)} °C` });
  if (vitals.diskPercent >= 90) found.push({ cause: `disk:${device.id}`, text: 'almost out of storage', note: `${vitals.diskPercent}% used` });
  if (software.state === 'behind') found.push({ cause: 'behind', text: 'not on the newest version', note: '' });
  return found;
}

/** One row per cause: a hub that is gone explains its speakers, and one old build may be on several devices. */
function needsALook(devices, now) {
  const missing = new Set(devices.filter(d => troubles(d, now).some(t => t.cause.startsWith('missing:'))).map(d => d.id));
  const rows = new Map();
  for (const device of devices) {
    if (missing.has(device.via)) continue;
    for (const { cause, text, note } of troubles(device, now)) {
      const row = rows.get(cause);
      if (row) row.devices.push(device);
      else rows.set(cause, { cause, text, note, devices: [device] });
    }
  }
  return [...rows.values()];
}

/** The last day as runs of use, each a share of the bar from 0 (a day ago) to 1 (now). */
export function useRuns(usedAt, now) {
  const start = now - DAY;
  const runs = [];
  for (const at of usedAt.map(Date.parse).sort((a, b) => a - b)) {
    const from = Math.max(0, (at - start) / DAY), to = Math.min(1, (at + USE_SLOT_MS - start) / DAY);
    if (to <= 0 || from >= 1) continue;
    const last = runs.at(-1);
    if (last && from - last.to < 1e-6) last.to = to;
    else runs.push({ from, to });
  }
  return runs;
}

/** The marks along the bar: every sixth hour of the clock that falls inside the last day. */
export function dayMarks(now) {
  const names = { 0: 'Midnight', 6: '6 AM', 12: 'Noon', 18: '6 PM' };
  const marks = [];
  for (let day = -1; day <= 0; day += 1) {
    for (const hour of [0, 6, 12, 18]) {
      const at = new Date(now);
      at.setDate(at.getDate() + day);
      at.setHours(hour, 0, 0, 0);
      const share = 1 - (now - at.getTime()) / DAY;
      if (share > 0.03 && share < 0.97) marks.push({ label: names[hour], at: share });
    }
  }
  return marks;
}

/** "until about 4:15 PM", from the end of the last quarter hour it was in use. */
export function lastUse(usedAt, now) {
  const end = Math.max(...usedAt.map(Date.parse)) + USE_SLOT_MS;
  if (end >= now) return 'in use a moment ago';
  return `until about ${when(end, now).replace(/^at /, '').replace('yesterday at ', '')}${dayStart(end) < dayStart(now) ? ' yesterday' : ''}`;
}

/** The few words beside a device in a plain list. */
export function resting(device, now) {
  const { connection, vitals } = device;
  if (connection.state === 'unknown') return device.place ?? '';
  if (connection.state === 'not-heard' && connection.lastSeenAt) return `Last heard from ${when(connection.lastSeenAt, now)}`;
  if (connection.detail) return connection.detail;
  // Only worth a word when it is running down.
  if (vitals.batteryPercent != null && vitals.charging === false) return `Battery ${vitals.batteryPercent}%`;
  return versionText(device) || (connection.state === 'asleep' ? 'Asleep' : 'Connected');
}

const matches = (device, words) => {
  const text = `${device.name} ${device.place ?? ''} ${device.now?.title ?? ''}`.toLowerCase();
  return words.every(word => text.includes(word));
};

/** @returns the page's sections, narrowed to a tab and a search. `counts` are always for every device. */
export function sections(devices, { now, tab = 'all', search = '' }) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = new Set(devices.filter(d => (tab === 'all' || kindOf(d) === tab) && matches(d, words)).map(d => d.id));
  const looks = needsALook(devices, now)
    .map(row => ({ ...row, devices: row.devices.filter(d => shown.has(d.id)) })).filter(row => row.devices.length);
  const left = new Map(devices.filter(d => shown.has(d.id)).map(d => [d.id, d]));
  const take = test => {
    const taken = [...left.values()].filter(test);
    taken.forEach(d => left.delete(d.id));
    return taken;
  };
  const playing = take(d => d.now && d.now.state !== 'showing');
  looks.forEach(row => row.devices.forEach(d => left.delete(d.id)));
  const used = take(d => useRuns(d.usedAt, now).length).sort((a, b) => Date.parse(b.usedAt.at(-1)) - Date.parse(a.usedAt.at(-1)));
  const boards = take(d => kindOf(d) === 'board');
  const other = take(d => kindOf(d) === 'other');
  return { playing, looks, used, idle: [...left.values()], boards, other };
}

export function counts(devices) {
  const of = { all: devices.length, screen: 0, speaker: 0, board: 0, other: 0 };
  devices.forEach(d => { of[kindOf(d)] += 1; });
  return of;
}

const WORDS = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const said = n => WORDS[n] ?? String(n);

/** The page in one line: "Two are playing, and one needs a look". */
export function headline({ playing, looks }) {
  const on = playing.filter(d => d.now.state === 'playing').length, bad = looks.length;
  const play = on && `${said(on)} ${on === 1 ? 'is' : 'are'} playing`;
  const look = bad && `${said(bad)} ${bad === 1 ? 'needs' : 'need'} a look`;
  if (play && look) return sentence(`${play}, and ${look}`);
  return sentence(play || look || 'nothing is playing, and nothing needs a look');
}

/** A folded section's one line. */
export function boardsLine(boards) {
  const lost = boards.filter(d => ['not-heard', 'unknown'].includes(d.connection.state)).length;
  const all = boards.length;
  if (!lost) return all === 1 ? 'One, heard from as expected' : `${sentence(said(all))}, all heard from as expected`;
  return `${sentence(said(all))}, ${said(lost)} not heard from yet`;
}

const NETWORK = dbm => (dbm >= -60 ? 'Strong' : dbm >= -72 ? 'Fair' : 'Weak');
const COMPARED = { current: 'newest', behind: 'a newer one is ready' };

/** Android on mains power still answers for a battery it does not have: always full, or always empty. */
const hasBattery = ({ type, vitals: v }) => v.batteryPercent != null && type !== 'shield-tv' && !(v.charging && v.batteryPercent === 0);

/** The panel's facts, leaving out what the device has not said. `names` gives a device's name by id. */
export function facts(device, names, now) {
  const { connection, software, vitals: v } = device;
  const state = { connected: 'Connected', asleep: 'Asleep or switched off', 'not-heard': 'Not answering', unknown: 'Does not report to Station' }[connection.state];
  const memory = v.memoryPercent != null ? `${v.memoryPercent}% used` : v.freeMemoryBytes != null ? `${Math.round(v.freeMemoryBytes / 1024)} KB free` : null;
  return [
    ['Status', state],
    ['Last heard', connection.state !== 'connected' && connection.lastSeenAt ? sentence(when(connection.lastSeenAt, now)) : null],
    ['Detail', !device.bootedAt && sentence(connection.detail)],
    ['Lock', device.lock && [LOCK_WORDS[device.lock.state], ['locked', 'not-watched'].includes(device.lock.state) ? null : device.lock.text].filter(Boolean).join('. ')],
    ['Room', device.place],
    ['Connects through', device.via && (names[device.via] ?? device.via)],
    ['Running since', device.bootedAt && sentence(when(device.bootedAt, now).replace(/^at /, 'today at '))],
    ['Version', software.state === 'none' ? null : [software.build ? versionText(device) : 'Unknown', COMPARED[software.state]].filter(Boolean).join(', ')],
    ['Battery', hasBattery(device) && `${v.batteryPercent}%${v.charging ? ', charging' : ''}`],
    ['Processor', v.cpuPercent != null && `${v.cpuPercent}% busy`],
    ['Temperature', v.temperatureC != null && `${Math.round(v.temperatureC)} °C`],
    ['Memory', memory],
    ['Storage', v.diskPercent != null && `${v.diskPercent}% used`],
    ['Wi-Fi', v.signalDbm != null && `${NETWORK(v.signalDbm)}, ${v.signalDbm} dBm`],
  ].filter(([, value]) => value).map(([label, value]) => ({ label, value }));
}

const POWER = { on: 'on', off: 'off', 'no-picture': 'no picture' };
const UNHEARD = { quiet: 'not connected', offline: 'not connected', unknown: 'not heard from yet' };

/** One screen of a device in a few words. Its power is only said while its page can be heard. */
export function screenLine({ role, power, connection }) {
  const line = [role === 'main' && 'main screen', UNHEARD[connection] ?? POWER[power]].filter(Boolean).join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** The picture in a screenshot's answer, or null when there is none to show. */
export function screenshotSource(result) {
  return /^image\/(png|jpeg|webp)$/.test(result?.type) && result.data ? `data:${result.type};base64,${result.data}` : null;
}

/** Why a screen did not do as told, in a sentence. `inUse` can be answered with "anyway". */
export function commandRefusal({ status, body }) {
  if (status === 401) return { text: 'Sign in as an administrator to do this.' };
  switch (body?.state) {
    case 'in_use': return { text: `${body.reason}.`, inUse: true };
    case 'offline': return { text: 'It isn\'t connected now, so nothing was sent.' };
    case 'no_answer': return { text: 'It didn\'t answer. It may have done it all the same.' };
    case 'unsupported': return { text: 'This screen can\'t do that.' };
    case 'failed': return { text: body.error ? `It didn't work: ${body.error}` : 'It didn\'t work.' };
    default: return { text: 'Station didn\'t answer. Try again in a moment.' };
  }
}
