/**
 * dscli device: what the household's devices are doing, and whether each is ours and trusted.
 *
 * Reads only. The device list comes from the running station, the same answer as Admin's
 * Devices page. Keys come from the server's own `screen-key` and `device-keys` tools.
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createLogStoreQuery, logStoreBaseFromSinkUrl } from '#adapters/logging/logStoreQuery.mjs';
import { abilitiesOf, listPeripherals, roleOf } from '../_deviceInventory.mjs';
import { auditDevices, parseKeys, parseScreens } from '../_deviceAudit.mjs';
import { printJson, printError, EXIT_OK, EXIT_FAIL, EXIT_USAGE, EXIT_BACKEND } from '../_output.mjs';

const HELP = `
dscli device — the household's devices

Usage:
  dscli device list [--role ROLE]      Every device: what it is, what it can do, its build
                                       Roles: terminal, hub, relay, panel, peripheral, server
  dscli device peripherals             What is attached to the relays, hubs and terminals
  dscli device show ID                 Everything the station knows about one
  dscli device logs ID [--q WORDS] [--hours N]
                                       Its newest log events (relays, hubs and panels)
  dscli device keys [ID]               Which screens are paired, and each phone's keys
  dscli device audit [ID] [--hours N]  Is each one our build, trusted, and whose is it?

Audit passes a device when it runs one of our builds, holds a key this server knows, and is
scoped: to one person (a phone) or to the household (a shared tablet, a kiosk, a TV).

Environment:
  DSCLI_BACKEND_URL     The running station (default: http://localhost:3111)
  DSCLI_SERVER          How to run a command on the server, when this is another computer:
                        "ssh server.example docker exec -u node dayside-station"
  DSCLI_LOG_STORE_URL   The log store. On the server it comes from the settings
`.trimStart();

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const ID = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
const runFile = promisify(execFile);

class CannotReach extends Error {}

async function get(deps, path) {
  const url = (process.env.DSCLI_BACKEND_URL || 'http://localhost:3111') + path;
  let response;
  try { response = await deps.fetch(url, { signal: AbortSignal.timeout(30_000) }); } catch (error) {
    throw new CannotReach(`${url}: ${error.message}`);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) return { status: response.status, error: body?.error ?? body?.code ?? 'request_failed' };
  return body;
}

async function read(deps, path) {
  const body = await get(deps, path);
  if (body.status && body.error) throw Object.assign(new Error(body.error), { status: body.status });
  return body;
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
  async show([id], deps) {
    const { devices } = await read(deps, '/api/v1/fleet/devices');
    return devices.find(device => device.id === id) ?? null;
  },
  async logs([id], deps, flags) {
    const query = new URLSearchParams({ ...(typeof flags.q === 'string' && { q: flags.q }), ...(flags.hours && { hours: flags.hours }) });
    const answer = await get(deps, `/api/v1/fleet/${id}?${query}`);
    if (answer.error === 'not_a_member') return null;
    if (answer.error) throw Object.assign(new Error(answer.error), { status: answer.status });
    return { id, info: answer.info, logs: answer.logs };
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
const NEEDS_ID = new Set(['show', 'logs']);
const TAKES_ID = new Set([...NEEDS_ID, 'keys', 'audit']);

async function run(parsed, deps) {
  if (parsed.help) {
    deps.stdout.write(HELP);
    return { exitCode: EXIT_OK };
  }
  const usage = (error, message) => {
    printError(deps.stderr, { error, message });
    return { exitCode: EXIT_USAGE };
  };
  const [name, ...args] = parsed.positional;
  if (!name || !Object.hasOwn(ACTIONS, name)) return usage('unknown_action', `Choose ${Object.keys(ACTIONS).join(', ')}.`);
  if (args.length > (TAKES_ID.has(name) ? 1 : 0) || (NEEDS_ID.has(name) && !args.length) || !args.every(id => ID.test(id))) {
    return usage('invalid_device_id', 'Give one device id shown by `dscli device list`, before any flags.');
  }
  const { hours } = parsed.flags;
  if (hours !== undefined && !/^[1-9]\d{0,2}$/.test(hours)) return usage('invalid_hours', 'Give --hours a number from 1 to 999.');
  try {
    const result = await ACTIONS[name](args, deps, parsed.flags);
    if (!result) {
      printError(deps.stderr, { error: 'not_found', id: args[0], ...(name === 'logs' && { message: 'Only devices that report to the station by themselves have logs here.' }) });
      return { exitCode: EXIT_FAIL };
    }
    printJson(deps.stdout, result);
    return { exitCode: EXIT_OK };
  } catch (error) {
    if (error instanceof CannotReach) {
      printError(deps.stderr, { error: 'backend_unreachable', message: error.message });
      return { exitCode: EXIT_BACKEND };
    }
    printError(deps.stderr, { error: 'request_failed', message: error.message, ...(error.status && { status: error.status }) });
    return { exitCode: EXIT_FAIL };
  }
}

export default {
  actions: Object.freeze(Object.keys(ACTIONS)),
  actionKinds: Object.freeze(Object.fromEntries(Object.keys(ACTIONS).map(name => [name, 'data']))),
  name: 'device',
  description: 'The household\'s devices: state, logs, keys and an audit',
  requiresBackend: true,
  run,
};
