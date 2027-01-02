/**
 * dscli device: what the household's devices are doing, and whether each is ours and trusted.
 *
 * One place to see and work every screen: it asks the station and never the device, so nobody needs to
 * sign in to a device or know its address. The device list is the same answer as Admin's Devices page.
 * Keys come from the server's own `screen-key` and `device-keys` tools.
 */
import { progressLine } from '../../../frontend/src/lib/deviceActivity/activityLine.js';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createLogStoreQuery, logStoreBaseFromSinkUrl } from '#adapters/logging/logStoreQuery.mjs';
import { abilitiesOf, listPeripherals, roleOf } from '../_deviceInventory.mjs';
import { auditDevices, parseKeys, parseScreens } from '../_deviceAudit.mjs';
import { printJson, printError, EXIT_OK, EXIT_FAIL, EXIT_USAGE, EXIT_BACKEND } from '../_output.mjs';
import { buildPackage, pushedCommit, signed, signingKey, update } from '../_deviceUpdate.mjs';
import { runDeviceTest } from '../_deviceTest.mjs';
import { createStationBrowser } from '../_stationBrowser.mjs';
import { addressOf, answersFrom, load, see, watch } from '../_deviceLook.mjs';
import { busUrl, playOnBus } from '../_deviceNotes.mjs';

const HELP = `
dscli device — the household's devices

Usage:
  dscli device list [--role ROLE]      Every device: what it is, what it can do, its build
                                       Roles: terminal, hub, relay, panel, peripheral, server
  dscli device peripherals             What is attached to the relays, hubs and terminals
  dscli device status [ID]             How each one is, and what is wrong with it
  dscli device show ID                 Everything the station knows about one
  dscli device logs ID [--q WORDS] [--hours N] [--lines N]
                                       Its newest log events; a terminal's own service log
  dscli device keys [ID]               Which screens are paired, and each phone's keys
  dscli device audit [ID] [--hours N]  Is each one our build, trusted, and whose is it?

Work a screen, through the station:
  dscli device screenshot ID --out FILE  What is on it now
  dscli device sound ID                  Does its sound still play? (makes no noise)
  dscli device reload ID --allow-write   Load its page again
  dscli device restart ID --allow-write  Start its app again
  dscli device show-page ID --allow-write  Bring its page to the front, or open it again
  dscli device volume ID LEVEL --allow-write
  dscli device on ID | off ID --allow-write
  dscli device equipment ID              What is attached to a station, by the names given in Admin
  dscli device hardware [ID]             The USB, display, Bluetooth and network hardware each one can see
  dscli device controls ID               What the app on it says can be done now
  dscli device do ID CONTROL --allow-write [--confirm]
                                         Do one of those. One that ends something needs --confirm

Work it as a person would, and test it:
  dscli device page ID [--has SELECTOR]  What its page says, and what can be pressed on it
  dscli device touch ID WORDS --allow-write [--hold MS]
                                         Press what has those words. Or --css SELECTOR, or --at X,Y with
                                         parts of the screen from 0 to 1. --to X,Y makes it a swipe
  dscli device key ID KEY --allow-write  enter, escape, back, tab, space, backspace, up, down, left, right, ok
  dscli device type ID TEXT --allow-write
  dscli device notes ID NOTES --allow-write  Play the piano into it: 60+64+67,72 is a chord, then a note.
                                         A Linux terminal has its notes sent on the station's midi topic, as its keyboard's are
  dscli device open ID PATH --allow-write [--test]
                                         Open a page of the station on it. With --test that page does not
                                         stop at school first, curfew, game time or the exercise before a game
  dscli device screen ID on|off --allow-write
  dscli device hold ID --allow-write [--minutes N | --end]
                                         Keep its page up, 10 minutes unless told: the home and lock screens and
                                         the idle timer stay away. Back on the device ends it. 60 is the most
  dscli device reboot ID --allow-write
  dscli device update ID --allow-write   Build its package from pushed code, sign it and install it. Linux devices only.
                                         It goes back by itself when its page or the station is not reached in 5 minutes.
                                         --back returns it to the release it had before
  dscli device test FILE --allow-write [--set NAME=VALUE,…] [--out FOLDER] [--headed]
                                         Run a test on the real devices. See tests/devices

After each deploy the station looks at the screens by itself:
  dscli device checks ID                 What it saw, newest first
  dscli device checks ID PAGE --out FILE   The newest picture of one page, such as home

Look at any page on the real screen, in any state. It is muted, saves nothing over HTTP, and the screen goes back after:
  dscli device see ID PATH|VIEW --out FILE --allow-write [--answers FILE] [--wait SELECTOR] [--press WORDS,WORDS] [--keep]
                                         Views: fitness:home, fitness:people, fitness:workout, fitness:joined-workout
                                         --answers is JSON that stands in for the station's: {"/api/v1/…": body}
                                         --keep leaves it up, until home or three minutes without a command
  dscli device home ID --allow-write     End that, and show the real page again
  dscli device state ID [MACHINE]        What the page's state machines hold, and the moves each takes
  dscli device move ID MACHINE MOVE --allow-write [--value JSON]
  dscli device eval ID CODE --allow-write  Run JavaScript in its page
  dscli device measure ID [--for SECONDS]  How smooth its page is, and what it holds
  dscli device load ID PATH,PATH --allow-write [--times N] [--for SECONDS]
                                         Open pages over and over, and say how it bears it
  dscli device watch ID [--minutes N]    Say each change in how it is

These, reload and restart are refused while somebody is using the screen, and say what is on. To do it
anyway add --interrupt. "no_answer" means it may or may not have happened; nothing is sent again.

Audit passes a device when it runs one of our builds, holds a key this server knows, and is
scoped: to one person (a phone) or to the household (a shared tablet, a kiosk, a TV).

Environment:
  DSCLI_BACKEND_URL     The running station (default: http://localhost:3111)
  DSCLI_SERVER          How to run a command on the server, when this is another computer:
                        "ssh server.example docker exec -u node dayside-station"
  DSCLI_LOG_STORE_URL   The log store. On the server it comes from the settings
  DSCLI_TOKEN_FILE      A signed-in person's token, for the browser that a test opens
  DSCLI_KEY_FILE        The device-operator key (default: ~/.config/dayside/keys/device-operator.key).
                        Only sent over https, or to this computer itself. The commands above need it
`.trimStart();

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const ID = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
const runFile = promisify(execFile);

class CannotReach extends Error {}
class Refused extends Error {}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The operator's key, for a station it may be sent to. Never in the clear over a network. */
function keyFor(url, deps) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' && !LOOPBACK.has(hostname)) return null;
  const file = process.env.DSCLI_KEY_FILE || join(homedir(), '.config/dayside/keys/device-operator.key');
  try { return (deps.readFile ?? readFileSync)(file, 'utf8').trim().replace(/^Authorization:\s*Bearer\s+/i, '') || null; } catch { return null; }
}

async function get(deps, path, { body: sent, timeoutMs = 30_000 } = {}) {
  const url = (process.env.DSCLI_BACKEND_URL || 'http://localhost:3111') + path;
  const key = keyFor(url, deps);
  let response;
  try {
    response = await deps.fetch(url, { signal: AbortSignal.timeout(timeoutMs),
      headers: { ...(key && { Authorization: `Bearer ${key}` }), ...(sent && { 'Content-Type': 'application/json' }) },
      ...(sent && { method: 'POST', body: JSON.stringify(sent) }) });
  } catch (error) {
    throw new CannotReach(`${url}: ${error.message}`);
  }
  const body = await response.json().catch(() => null);
  // A command that did not work still says how it ended.
  if (sent && body && Object.hasOwn(body, 'state')) return body;
  if (!response.ok || !body) return { status: response.status, error: body?.error ?? body?.code ?? 'request_failed' };
  return body;
}

async function putPart(deps, path, part) {
  const url = (process.env.DSCLI_BACKEND_URL || 'http://localhost:3111') + path, key = keyFor(url, deps);
  const response = await deps.fetch(url, { method: 'PUT', signal: AbortSignal.timeout(95_000), body: part,
    headers: { 'Content-Type': 'application/octet-stream', ...(key && { Authorization: `Bearer ${key}` }) } });
  return await response.json().catch(() => null) ?? { ok: false, error: 'status ' + response.status };
}

async function getPicture(deps, path) {
  const url = (process.env.DSCLI_BACKEND_URL || 'http://localhost:3111') + path, key = keyFor(url, deps);
  const response = await deps.fetch(url, { signal: AbortSignal.timeout(30_000), headers: key ? { Authorization: `Bearer ${key}` } : {} });
  if (!response.ok) throw new Error(`The station answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const KEY_NEEDED = 'The station needs the device-operator key. Set DSCLI_KEY_FILE, and an https DSCLI_BACKEND_URL.';

async function read(deps, path) {
  const body = await get(deps, path);
  if (body.error === 'operator_required') throw new Refused(KEY_NEEDED);
  if (body.status && body.error) throw Object.assign(new Error(body.error), { status: body.status });
  return body;
}

const OUTCOMES = {
  in_use: 'Somebody is using it. Add --interrupt to do it anyway.',
  offline: 'It is not in touch with the station now.',
  no_answer: 'It did not answer. It may or may not have done it; nothing is sent again.',
  unsupported: 'This device does not take that command.',
  failed: 'It tried and could not.',
};

/** Tells a screen to do something, and answers with what it did. */
async function command(deps, id, action, { params, interrupt = false } = {}) {
  const answer = await get(deps, `/api/v1/fleet/${id}/commands`, { body: { action, ...(params && { params }), interrupt }, timeoutMs: 90_000 });
  if (answer.state === 'done') return answer.result;
  if (answer.error === 'operator_required') {
    throw new Refused(KEY_NEEDED);
  }
  const { ok, ...rest } = answer;
  throw Object.assign(new Error(OUTCOMES[answer.state] ?? answer.error), { status: answer.status, answer: answer.state && rest });
}

/**
 * Plays notes into a device. The station is asked first: an Android screen takes `notes` and plays them into its app.
 * A Linux terminal has no such command, and its keyboard reaches its page over the event bus, so the notes are sent
 * there as the MIDI recorder sends them. Any other device that does not take them says so.
 */
async function playNotes(deps, id, params, { interrupt = false } = {}) {
  try {
    return await command(deps, id, 'notes', { params, interrupt });
  } catch (error) {
    if (error.answer?.state !== 'unsupported' || !error.answer.commands?.length) throw error;
    const device = (await read(deps, '/api/v1/fleet/devices')).devices.find(row => row.id === id);
    if (device?.type !== 'linux-pc') throw error;
    const base = process.env.DSCLI_BACKEND_URL || 'http://localhost:3111', key = keyFor(base, deps);
    if (!key) throw new Refused(KEY_NEEDED);
    return playOnBus({ url: busUrl(base), headers: { Authorization: `Bearer ${key}` }, notes: params.notes, bus: deps.bus });
  }
}

/** Runs one of the server's own tools, there or here. */
async function serverTool(name, args) {
  const [command, ...before] = [...(process.env.DSCLI_SERVER ?? '').split(' ').filter(Boolean), 'node'];
  const { stdout } = await runFile(command, [...before, `tools/cli/${name}.cli.mjs`, ...args], { cwd: ROOT, timeout: 60_000 });
  return stdout;
}

async function logQuery(deps) {
  let baseUrl = process.env.DSCLI_LOG_STORE_URL;
  // The settings name the store as the server reaches it, which is no use from another computer.
  if (!baseUrl && !process.env.DSCLI_SERVER) baseUrl = logStoreBaseFromSinkUrl((await deps.getConfigService()).get?.('logging.remoteSink')?.url);
  if (!baseUrl) throw new Error('No log store. Set DSCLI_LOG_STORE_URL.');
  return createLogStoreQuery({ baseUrl, fetchImpl: deps.fetch });
}

/** What the access rules saw each device present, while warning mode is on. */
async function heardFrom(deps, hours) {
  const query = deps.queryLogs ?? await logQuery(deps);
  const [summary] = await query('_time:1h _msg:"iam.warning.summary" | limit 1');
  if (!summary) throw new Error('Warning mode is off, so nothing records what a device presents.');
  const rows = await query(`_time:${hours}h (_msg:"iam.warning.would_refuse" or _msg:"iam.warning.repeated") "data.device":* `
    + '| stats by ("data.device", "data.caller") sum("data.count") as n, max(_time) as last');
  return rows.map(row => ({ device: row['data.device'], caller: row['data.caller'], count: Number(row.n) || 0, lastAt: row.last ?? null }));
}

/** Each fact on its own: one that cannot be read is null, and the answer says so. */
async function trustFacts(deps, { hours = 24 } = {}) {
  const tool = deps.serverTool ?? serverTool;
  const unread = [];
  const fact = async (name, work) => {
    try { return await work(); } catch (error) { unread.push({ fact: name, message: error.message.split('\n')[0] }); return null; }
  };
  const [screens, keys, heard] = await Promise.all([
    fact('paired screens', async () => parseScreens(await tool('screen-key', ['list']))),
    fact('phone keys', async () => parseKeys(await tool('device-keys', ['list']))),
    fact('what devices present', () => heardFrom(deps, hours)),
  ]);
  return { screens, keys, heard, unread };
}

const brief = (device, flags) => ({ id: device.id, name: device.name, role: roleOf(device), type: device.type, place: device.place,
  can: abilitiesOf(device, flags), connection: device.connection.state, lastSeenAt: device.connection.lastSeenAt,
  build: device.software.build?.id ?? null, software: device.software.state });

/** How one device is, in a line: what is wrong first. */
const condition = device => ({ id: device.id, name: device.name, connection: device.connection.state, lastSeenAt: device.connection.lastSeenAt,
  build: device.software.build?.id ?? null, software: device.software.state, startedAt: device.startedAt ?? null,
  now: device.now && { state: device.now.state, title: device.now.title, progress: progressLine(device.now.progress) || null },
  problems: (device.health ?? []).filter(row => row.state !== 'ok'), commands: device.commands ?? [],
  ...(device.screens?.length && { screens: device.screens }) });

const NOT_READABLE = {
  permission: 'The device has no permission to read it',
  unsupported: 'The device has no way to read it',
  failed: 'The device tried to read it and could not',
  not_reported: 'The device does not report it',
};
const OLD_LIST = 'An old list: it says what was connected at receivedAt, not now';
const hardwareOf = ({ interfaces, ...device }) => ({ ...device, ...(!device.current && { note: OLD_LIST }), interfaces: Object.fromEntries(Object.entries(interfaces)
  .map(([kind, section]) => [kind, section.reason ? { ...section, reason: NOT_READABLE[section.reason] ?? section.reason } : section])) });

/** The station's own answer about what each device can do, by id. */
const flagsById = async deps => Object.fromEntries((await read(deps, '/api/v1/device')).devices.map(row => [row.id, row.capabilities]));

const ACTIONS = {
  async list(_args, deps, { role }) {
    const [{ at, devices }, flags] = await Promise.all([read(deps, '/api/v1/fleet/devices'), flagsById(deps)]);
    const rows = devices.map(device => brief(device, flags[device.id])).filter(row => !role || row.role === role);
    return { at, count: rows.length, devices: rows };
  },
  async peripherals(_args, deps) {
    const [{ at, devices }, { devices: config }, fitness] = await Promise.all([
      read(deps, '/api/v1/fleet/devices'), read(deps, '/api/v1/device/config'), get(deps, '/api/v1/fitness')]);
    const { peripherals, notRecorded } = listPeripherals({ devices, config, fitness: fitness.error ? null : fitness });
    return { at, count: peripherals.length, peripherals, notRecorded };
  },
  async status([id], deps) {
    const { at, devices } = await read(deps, '/api/v1/fleet/devices');
    if (!id) return { at, count: devices.length, devices: devices.map(condition) };
    const device = devices.find(row => row.id === id);
    return device ? { at, ...condition(device), health: device.health ?? [], attached: device.attached ?? [], displays: device.displays ?? [], vitals: device.vitals } : null;
  },
  async show([id], deps) {
    const { devices } = await read(deps, '/api/v1/fleet/devices');
    return devices.find(device => device.id === id) ?? null;
  },
  async logs([id], deps, flags) {
    const query = new URLSearchParams({ ...(typeof flags.q === 'string' && { q: flags.q }), ...(flags.hours && { hours: flags.hours }) });
    const answer = await get(deps, `/api/v1/fleet/${id}?${query}`);
    // A terminal keeps its own service log. A device that takes no commands has none here.
    if (answer.error === 'not_a_member') {
      const { devices } = await read(deps, '/api/v1/fleet/devices');
      if (!devices.find(device => device.id === id)?.commands?.includes('logs')) return null;
      const lines = await command(deps, id, 'logs', { params: { lines: Number(flags.lines) || 100 } });
      return { id, lines: typeof flags.q === 'string' ? lines.filter(line => line.toLowerCase().includes(flags.q.toLowerCase())) : lines };
    }
    if (answer.error) throw Object.assign(new Error(answer.error), { status: answer.status });
    return { id, info: answer.info, logs: answer.logs };
  },
  async screenshot([id], deps, { out }) {
    const { type, data } = await command(deps, id, 'screenshot');
    const picture = Buffer.from(data, 'base64');
    // Never over a file that is already there.
    (deps.writeFile ?? writeFileSync)(out, picture, { flag: 'wx' });
    return { id, type, bytes: picture.length, out };
  },
  sound: async ([id], deps) => ({ id, sound: (await command(deps, id, 'sound')).state }),
  reload: async ([id], deps, { interrupt }) => ({ id, done: 'reload', result: await command(deps, id, 'reload', { interrupt: interrupt === true }) }),
  restart: async ([id], deps, { interrupt }) => ({ id, done: 'restart', result: await command(deps, id, 'restart', { interrupt: interrupt === true }) }),
  'show-page': async ([id], deps) => ({ id, done: 'show-page', result: await command(deps, id, 'show') }),
  volume: async ([id, level], deps) => ({ id, result: await read(deps, `/api/v1/device/${id}/volume/${level}`) }),
  on: async ([id], deps) => ({ id, result: await read(deps, `/api/v1/device/${id}/on`) }),
  off: async ([id], deps) => ({ id, result: await read(deps, `/api/v1/device/${id}/off`) }),
  page: async ([id], deps, { has }) => ({ id, ...await command(deps, id, 'page', { params: typeof has === 'string' ? { has } : {} }) }),
  async touch([id, words], deps, { css, at, to, hold, interrupt }) {
    const params = { ...(words && { name: words }), ...(typeof css === 'string' && { css }), ...(at && { at: spot(at) }), ...(to && { to: spot(to) }), ...(hold && { ms: Number(hold) }) };
    return { id, ...await command(deps, id, 'touch', { params, interrupt: interrupt === true }) };
  },
  key: async ([id, key], deps, { interrupt }) => ({ id, ...await command(deps, id, 'key', { params: { key }, interrupt: interrupt === true }) }),
  type: async ([id, text], deps, { interrupt }) => ({ id, ...await command(deps, id, 'key', { params: { text }, interrupt: interrupt === true }) }),
  notes: async ([id, played], deps, { interrupt }) => ({ id, ...await playNotes(deps, id, { notes: notesOf(played) }, { interrupt: interrupt === true }) }),
  open: async ([id, path], deps, { interrupt, test }) => ({ id, ...await command(deps, id, 'open', { params: { path, ...(test === true && { test }) }, interrupt: interrupt === true }) }),
  hold: async ([id], deps, { minutes, end, interrupt }) => ({ id, ...await command(deps, id, 'hold', { params: { seconds: end === true ? 0 : (Number(minutes) || 10) * 60 }, interrupt: interrupt === true }) }),
  screen: async ([id, on], deps, { interrupt }) => ({ id, screen: on, result: await command(deps, id, `screen-${on}`, { interrupt: interrupt === true }) }),
  async see([id, given], deps, { out, answers, wait, press, keep, interrupt }) {
    const path = await addressOf(given, route => read(deps, route));
    return see({ id, path, keep: keep === true, interrupt: interrupt === true, wait: typeof wait === 'string' ? wait : null,
      answers: typeof answers === 'string' ? (deps.answersFrom ?? answersFrom)(answers) : null, touch: typeof press === 'string' ? press.split(',') : [],
      send: (device, action, options) => command(deps, device, action, options),
      picture: (type, data) => { const bytes = Buffer.from(data, 'base64'); (deps.writeFile ?? writeFileSync)(out, bytes, { flag: 'wx' }); return { type, bytes: bytes.length, out }; } });
  },
  home: async ([id], deps) => ({ id, ...await command(deps, id, 'home') }),
  state: async ([id, machine], deps) => ({ id, ...await command(deps, id, 'state', { params: machine ? { machine } : {} }) }),
  move: async ([id, machine, move], deps, { value, interrupt }) => ({ id, ...await command(deps, id, 'move', { params: { machine, move, ...(value !== undefined && { value: JSON.parse(value) }) }, interrupt: interrupt === true }) }),
  eval: async ([id, js], deps, { interrupt }) => ({ id, ...await command(deps, id, 'eval', { params: { js }, interrupt: interrupt === true }) }),
  measure: async ([id], deps, flags) => ({ id, ...await command(deps, id, 'measure', { params: { seconds: Number(flags.for) || 5 } }) }),
  async load([id, given], deps, { times, interrupt, ...flags }) {
    const paths = [];
    for (const one of given.split(',')) paths.push(await addressOf(one, route => read(deps, route)));
    return load({ id, paths, times: Number(times) || 5, seconds: Number(flags.for) || 3, interrupt: interrupt === true, say: line => deps.stderr.write(line + '\n'),
      send: (device, action, options) => command(deps, device, action, options) });
  },
  watch: async ([id], deps, { minutes }) => watch({ id, minutes: Number(minutes) || 5, say: line => deps.stderr.write(line + '\n'), ...deps.watchTime,
    status: async () => {
      const device = (await read(deps, '/api/v1/fleet/devices')).devices.find(row => row.id === id);
      if (!device) throw new Error(`There is no device ${id}`);
      return condition(device);
    } }),
  async checks([id, page], deps, { out }) {
    const { runs } = await read(deps, `/api/v1/fleet/${id}/screen-checks`);
    if (!page) return { id, runs };
    const run = runs.find(({ pages }) => pages[page]?.picture);
    if (!run) throw new Error(`There is no picture of "${page}". Pages: ${Object.keys(runs[0]?.pages ?? {}).join(', ') || 'none yet'}`);
    const bytes = await getPicture(deps, `/api/v1/fleet/${id}/screen-checks/${run.build}/${page}`);
    (deps.writeFile ?? writeFileSync)(out, bytes, { flag: 'wx' });
    return { id, page, build: run.build, ...run.pages[page], out, bytes: bytes.length };
  },
  async update([id], deps, { back, interrupt }) {
    const deviceOf = async () => {
      const device = (await read(deps, '/api/v1/fleet/devices')).devices.find(row => row.id === id);
      if (!device) throw new Error(`There is no device ${id}`);
      return device;
    };
    const { build } = (await deviceOf()).software ?? {};
    if (build?.form !== 'linux' || !build.target) throw new Error(`${id} does not run a Linux package`);
    return (deps.update ?? update)({ id, back: back === true, say: line => deps.stderr.write(line + '\n'),
      async prepare() {
        const commit = pushedCommit(ROOT), key = signingKey();
        deps.stderr.write(`building ${build.target} from ${commit.slice(0, 10)}\n`);
        const base = process.env.DAYSIDE_BASE_PATH;
        if (!base) throw new Error('Set DAYSIDE_BASE_PATH, where the household\'s device files are');
        const { bytes } = buildPackage({ root: ROOT, target: build.target, devices: join(base, 'data/household/linux') });
        return { bytes, ...signed({ bytes, target: build.target, key }) };
      },
      put: (digest, at, part) => putPart(deps, `/api/v1/fleet/${id}/package/${digest}?at=${at}`, part),
      send: (action, params) => command(deps, id, action, { params, interrupt: interrupt === true }).then(result => ({ state: 'done', result }), error => { if (error.answer) return error.answer; throw error; }),
      last: async () => (await deviceOf()).update });
  },
  reboot: async ([id], deps, { interrupt }) => ({ id, done: 'reboot', result: await command(deps, id, 'reboot', { interrupt: interrupt === true }) }),
  async test([file], deps, { out = '_deleteme/device-tests', headed, interrupt, set }) {
    const settings = Object.fromEntries((typeof set === 'string' ? set.split(',') : []).map(row => row.split('=')));
    const browser = (deps.stationBrowser ?? createStationBrowser)({ station: process.env.DSCLI_BACKEND_URL || 'http://localhost:3111', headed: headed === true });
    try {
      return await (deps.runDeviceTest ?? runDeviceTest)({ file, out, settings, interrupt: interrupt === true, browser: browser.open, say: line => deps.stderr.write(line + '\n'),
        send: (id, action, options) => (action === 'notes' ? playNotes(deps, id, options.params, options) : command(deps, id, action, options)).catch(error => { throw Object.assign(error, { cause: error.answer?.error ?? error.answer?.reason }); }),
        read: async id => {
          const device = (await read(deps, '/api/v1/fleet/devices')).devices.find(row => row.id === id);
          if (!device) throw new Error(`There is no device ${id}`);
          return condition(device);
        } });
    } finally { await browser.close(); }
  },
  equipment: async ([id], deps) => command(deps, id, 'equipment'),
  async hardware([id], deps) {
    const { devices } = await read(deps, '/api/v1/fleet/hardware');
    if (!id) return { count: devices.length, devices: devices.map(hardwareOf) };
    const device = devices.find(row => row.id === id);
    return device ? hardwareOf(device) : null;
  },
  async controls([id], deps) {
    return { id, ...await command(deps, id, 'controls') };
  },
  async do([id, control], deps, { confirm }) {
    return { id, ...await command(deps, id, 'do', { params: { control, confirmed: confirm === true } }) };
  },
  async keys([id], deps) {
    const { screens, keys, unread } = await trustFacts({ ...deps, queryLogs: async () => [{}] });
    const mine = (rows, field) => rows && rows.filter(row => !id || row[field] === id);
    return { screens: mine(screens, 'id'), keys: mine(keys, 'deviceId'), unread };
  },
  async audit([id], deps, { hours = '24' }) {
    const [{ at, devices }, { devices: config }, flags, { unread, ...facts }] = await Promise.all([
      read(deps, '/api/v1/fleet/devices'), read(deps, '/api/v1/device/config'), flagsById(deps), trustFacts(deps, { hours })]);
    if (id && !devices.some(device => device.id === id)) return null;
    return { at, ...auditDevices({ devices: id ? devices.filter(device => device.id === id) : devices, config, flags, ...facts }), unread };
  },
};
/** `0.5,0.25`, parts of the screen's width and height. */
const spot = given => { const [x, y, ...more] = String(given).split(',').map(Number); return more.length ? null : { x, y }; };

/** `60+64+67,72`: notes together, then the next. Each is held for 450 ms, and 150 ms pass before the next. */
const notesOf = played => played.split(',').flatMap((chord, at) => chord.split('+').map(note => ({ note: Number(note), ...(at && { at: at * 600 }), ms: 450 })));

/** Actions that take one more word after the device. */
const SECOND = { volume: 'invalid_level', do: 'missing_control', touch: 'missing_target', key: 'missing_key', type: 'missing_text', notes: 'missing_notes', open: 'missing_path', screen: 'missing_state', see: 'missing_path', eval: 'missing_code', load: 'missing_path', state: 'invalid_machine', move: 'missing_move' };
const WRITES = new Set(['reload', 'restart', 'show-page', 'volume', 'on', 'off', 'do', 'touch', 'key', 'type', 'notes', 'open', 'hold', 'screen', 'reboot', 'update', 'test', 'see', 'home', 'move', 'eval', 'load']);
const NEEDS_ID = new Set(['show', 'logs', 'screenshot', 'sound', 'equipment', 'controls', 'page', 'state', 'measure', 'watch', 'checks', ...WRITES].filter(name => name !== 'test'));
const TAKES_ID = new Set([...NEEDS_ID, 'status', 'hardware', 'keys', 'audit']);

async function run(parsed, deps) {
  if (parsed.help) {
    deps.stdout.write(HELP);
    return { exitCode: EXIT_OK };
  }
  const usage = (error, message) => {
    printError(deps.stderr, { error, message });
    return { exitCode: EXIT_USAGE };
  };
  const [name, ...given] = parsed.positional;
  const args = Object.hasOwn(SECOND, name) || name === 'checks' ? given.slice(0, 1) : given;
  if (!name || !Object.hasOwn(ACTIONS, name)) return usage('unknown_action', `Choose ${Object.keys(ACTIONS).join(', ')}.`);
  if (name === 'test') {
    const { set } = parsed.flags;
    if (set !== undefined && !/^\w+=[\w-]+(,\w+=[\w-]+)*$/.test(set)) return usage('invalid_setting', 'Give --set NAME=VALUE, with a comma between two.');
    if (given.length !== 1) return usage('missing_test', 'Give one test file, such as tests/devices/call-tablet.mjs.');
  } else if (args.length > (TAKES_ID.has(name) ? 1 : 0) || (NEEDS_ID.has(name) && !args.length) || !args.every(id => ID.test(id))) {
    return usage('invalid_device_id', 'Give one device id shown by `dscli device list`, before any flags.');
  }
  if (name === 'volume') {
    if (given.length !== 2 || !/^\d{1,3}$/.test(given[1]) || Number(given[1]) > 100) return usage('invalid_level', 'Give a level from 0 to 100, after the device id.');
    args.push(given[1]);
  }
  if (name === 'do') {
    if (given.length !== 2) return usage('missing_control', 'Give one control shown by `dscli device controls ID`, after the device id.');
    args.push(given[1]);
  }
  if (name === 'touch') {
    const { css, at, to, hold } = parsed.flags;
    if (given.length > 2 || [given[1], css, at].filter(Boolean).length !== 1) return usage('missing_target', 'Give the words on what to press, or --css SELECTOR, or --at X,Y.');
    if ([at, to].some(place => place !== undefined && !/^(0|1|0?\.\d+),(0|1|0?\.\d+)$/.test(place))) return usage('invalid_place', 'Give a place as X,Y, each from 0 to 1.');
    if (hold !== undefined && !/^[1-9]\d{0,4}$/.test(hold)) return usage('invalid_hold', 'Give --hold in milliseconds.');
    if (given[1]) args.push(given[1]);
  } else if (name === 'state' || name === 'move') {
    if (name === 'move' ? given.length !== 3 : given.length > 2) return usage(SECOND[name], 'See `dscli device state ID` for the machines and the moves each takes.');
    args.push(...given.slice(1));
  } else if (Object.hasOwn(SECOND, name) && !['volume', 'do'].includes(name)) {
    if (given.length !== 2 || (name === 'screen' && !['on', 'off'].includes(given[1])) || (name === 'notes' && !/^\d{1,3}([+,]\d{1,3})*$/.test(given[1]))) {
      return usage(SECOND[name], 'See `dscli device --help` for what goes after the device id.');
    }
    args.push(given[1]);
  }
  if (name === 'checks' && given.length > 1) args.splice(1, 1, given[1]);
  if ((['screenshot', 'see'].includes(name) || (name === 'checks' && args[1])) && typeof parsed.flags.out !== 'string') return usage('missing_out', 'Say where to put the picture: --out FILE.');
  if (WRITES.has(name) && !deps.allowWrite) return usage('allow_write_required', 'This changes what the screen does. Add --allow-write.');
  for (const [flag, most] of [['for', 20], ['times', 200], ['minutes', name === 'hold' ? 60 : 600]]) {
    const given = parsed.flags[flag];
    if (given !== undefined && !(/^[1-9]\d{0,2}$/.test(given) && Number(given) <= most)) return usage('invalid_number', `Give --${flag} a number from 1 to ${most}.`);
  }
  if (parsed.flags.value !== undefined) { try { JSON.parse(parsed.flags.value); } catch { return usage('invalid_value', 'Give --value as JSON.'); } }
  const { hours, lines } = parsed.flags;
  if (lines !== undefined && !(/^[1-9]\d{0,2}$/.test(lines) && lines <= 500)) return usage('invalid_lines', 'Give --lines a number from 1 to 500.');
  if (hours !== undefined && !/^[1-9]\d{0,2}$/.test(hours)) return usage('invalid_hours', 'Give --hours a number from 1 to 999.');
  try {
    const result = await ACTIONS[name](args, deps, parsed.flags);
    if (!result) {
      printError(deps.stderr, { error: 'not_found', id: args[0], ...(name === 'logs' && { message: 'Only devices that report to the station by themselves have logs here.' }) });
      return { exitCode: EXIT_FAIL };
    }
    printJson(deps.stdout, result);
    return { exitCode: ['test', 'load', 'watch', 'update'].includes(name) && !result.ok ? EXIT_FAIL : EXIT_OK };
  } catch (error) {
    if (error instanceof CannotReach) {
      printError(deps.stderr, { error: 'backend_unreachable', message: error.message });
      return { exitCode: EXIT_BACKEND };
    }
    if (error instanceof Refused) {
      printError(deps.stderr, { error: 'operator_required', message: error.message });
      return { exitCode: EXIT_FAIL };
    }
    if (error.answer) {
      printError(deps.stderr, { id: args[0], ...error.answer, error: error.answer.state, ...(error.answer.error && { cause: error.answer.error }), message: error.message });
      return { exitCode: EXIT_FAIL };
    }
    printError(deps.stderr, { error: 'request_failed', message: error.message, ...(error.status && { status: error.status }) });
    return { exitCode: EXIT_FAIL };
  }
}

export default {
  actions: Object.freeze(Object.keys(ACTIONS)),
  actionKinds: Object.freeze(Object.fromEntries(Object.keys(ACTIONS).map(name => [name, WRITES.has(name) ? 'command' : 'data']))),
  name: 'device',
  description: 'The household\'s devices: how they are, their logs and keys, and working their screens',
  requiresBackend: true,
  run,
};
