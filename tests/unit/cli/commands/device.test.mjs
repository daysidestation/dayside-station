import { afterEach, describe, expect, it, vi } from 'vitest';
import device from '../../../../tools/cli/commands/device.mjs';
import { parseArgv } from '../../../../tools/cli/_argv.mjs';

const software = (state, id = null) => ({ state, build: id && { id }, newest: null });
const row = (id, type, state, extra = {}) => ({ id, name: id, type, place: null, via: null, sources: [],
  connection: { state: 'connected', lastSeenAt: '2026-01-02T00:00:00.000Z', detail: '' }, software: software(state, state === 'unlisted' ? '1.2' : null), ...extra });

const DEVICES = [
  row('pocket', 'phone', 'unlisted'), row('den-tv', 'shield-tv', 'unlisted'), row('desk-pc', 'linux-pc', 'none'),
  row('gym', 'linux-pc', 'unlisted', { sources: ['fitness'] }), row('music-hub', 'hub', 'unlisted', { sources: ['playback-hub'] }),
  row('paper', 'display', 'unlisted'), row('board', 'relay', 'unknown'), row('box', 'speaker', 'none', { via: 'music-hub' }), row('server', 'server', 'unlisted'),
];
const CONFIG = { pocket: { owner: 'user_1' }, 'desk-pc': {}, board: { peripherals: { scale: 'Scale 1', scanner: { name: 'Scanner 1', link: 'Bluetooth' } } } };
const FITNESS = { devices: { heart_rate: { 101: 'user_1' }, cadence: { 202: 'bike' } }, equipment: [{ id: 'bike', name: 'Bike' }] };
const TOOLS = {
  'screen-key': 'den-tv\tmedia:use\ndesk-pc\tnot paired\ngym\tfitness:use\n',
  'device-keys': 'pocket  device-1  device  active  StrongBox  2026-01-01\npocket  unlock-1  unlock  pending  StrongBox  2026-01-01\n',
};
const heard = (name, caller, n = '3') => ({ 'data.device': name, 'data.caller': caller, n, last: '2026-01-02T00:00:00Z' });

let log = [heard('garage-sensors', 'service'), heard('playback-hub', 'service'), heard('playback-hub', 'device', '7')];

async function run(line, over = {}) {
  const parsed = parseArgv(['device', ...line.split(' ').filter(Boolean)]);
  const out = [], err = [], asked = [];
  const answers = { '/api/v1/fleet/devices': { ok: true, at: 'now', devices: DEVICES }, '/api/v1/device/config': { devices: CONFIG }, '/api/v1/fitness': FITNESS,
    '/api/v1/device': { devices: [{ id: 'den-tv', capabilities: { volume: 'explicit', deviceControl: true, videoCall: false } }] },
    '/api/v1/fleet/music-hub': { ok: true, info: [], logs: { available: true, events: [] } } };
  const { exitCode } = await device.run(parsed, {
    stdout: { write: text => out.push(text) }, stderr: { write: text => err.push(text) },
    fetch: async url => {
      const path = new URL(url).pathname;
      asked.push(new URL(url).pathname + new URL(url).search);
      return answers[path] ? Response.json(answers[path]) : Response.json({ ok: false, error: 'not_a_member' }, { status: 404 });
    },
    serverTool: async name => TOOLS[name],
    queryLogs: async query => (query.includes('summary') ? [{}] : log), ...over,
  });
  return { exitCode, asked, out: out.length ? JSON.parse(out.join('')) : null, err: err.length ? JSON.parse(err.join('')) : null };
}
const byId = rows => Object.fromEntries(rows.map(item => [item.id, item]));

afterEach(() => vi.unstubAllEnvs());

it('says what each device is and what it can do', async () => {
  const { out } = await run('list');
  const rows = byId(out.devices);
  expect(rows['den-tv']).toMatchObject({ role: 'terminal', can: ['screen', 'plays media', 'volume', 'power'], build: '1.2' });
  expect([rows['music-hub'].role, rows.board.role, rows.paper.role, rows.box.role]).toEqual(['hub', 'relay', 'panel', 'peripheral']);
  expect((await run('list --role hub')).out.devices.map(item => item.id)).toEqual(['music-hub']);
});

it('lists what is attached, and names a board that records nothing', async () => {
  const { out } = await run('peripherals');
  expect(out.peripherals).toEqual(expect.arrayContaining([
    { kind: 'scale', name: 'Scale 1', attachedTo: 'board' }, { kind: 'scanner', name: 'Scanner 1', link: 'Bluetooth', attachedTo: 'board' },
    expect.objectContaining({ kind: 'cadence sensor', name: 'Bike', attachedTo: 'gym' }), expect.objectContaining({ id: 'box', attachedTo: 'music-hub' })]));
  expect(out.notRecorded).toEqual([]);
  const bare = await run('peripherals', { fetch: async url => Response.json(new URL(url).pathname === '/api/v1/fleet/devices' ? { devices: DEVICES } : { devices: {} }) });
  expect(bare.out.notRecorded).toEqual(['board']);
});

it('passes a device only with our build, a known key and a scope', async () => {
  const { out } = await run('audit');
  const rows = byId(out.devices);
  expect(rows['den-tv']).toMatchObject({ ok: true, trust: { ok: true }, scope: { kind: 'household' } });
  expect(rows.pocket).toMatchObject({ ok: true, scope: { kind: 'person', person: 'user_1' } });
  expect(rows.gym.ok).toBe(true);
  expect(rows['desk-pc']).toMatchObject({ ok: false, build: { ok: false, state: 'none' }, trust: { ok: false } });
  // Its key works, and it still calls without it.
  expect(rows['music-hub']).toMatchObject({ ok: false, trust: { ok: false, unprovenCalls: 7, lastUnprovenAt: '2026-01-02T00:00:00Z' } });
  // The panels share a key, so one panel proves nothing.
  expect(rows.paper).toMatchObject({ ok: false, trust: { ok: null } });
  expect(rows.board.trust).toMatchObject({ ok: false, keys: [] });
  expect(out).toMatchObject({ ok: false, passed: 3, count: 7, notJudged: ['box'], unread: [] });
});

it('never passes a device on a fact it could not read', async () => {
  const { out } = await run('audit', { serverTool: async () => { throw new Error('no route to host'); }, queryLogs: async () => [] });
  expect(out.passed).toBe(0);
  expect(out.unread.map(item => item.fact)).toEqual(['paired screens', 'phone keys', 'what devices present']);
  expect(byId(out.devices)['den-tv'].trust.ok).not.toBe(true);
});

it('fails a phone with no owner, or with only a waiting key', async () => {
  const { out } = await run('audit pocket', { serverTool: async name => (name === 'device-keys' ? 'pocket device-1 device pending' : '') });
  expect(out.devices[0].trust).toMatchObject({ ok: false, why: 'No device key the server knows' });
  const { out: strays } = await run('audit pocket', { fetch: async url => Response.json({ devices: new URL(url).pathname.endsWith('/fleet/devices') ? DEVICES : [] }) });
  expect(strays.devices[0].scope).toMatchObject({ ok: false, person: null });
});

it('reads one device, its logs and its keys', async () => {
  expect((await run('show den-tv')).out.id).toBe('den-tv');
  expect((await run('show nobody')).err).toMatchObject({ error: 'not_found' });
  expect((await run('logs music-hub --q error --hours 2')).asked).toEqual(['/api/v1/fleet/music-hub?q=error&hours=2']);
  expect((await run('logs den-tv')).exitCode).toBe(1);
  expect((await run('keys pocket')).out.keys).toHaveLength(2);
});

it('refuses a wrong action, id or window before asking anything', async () => {
  for (const line of ['', 'reboot den-tv', 'show', 'show ../admin', 'show a b', 'audit --hours 2h']) {
    const { exitCode, asked } = await run(line);
    expect([line, exitCode, asked]).toEqual([line, 2, []]);
  }
});

it('says when the station cannot be reached', async () => {
  const { exitCode, err } = await run('list', { fetch: async () => { throw new Error('refused'); } });
  expect([exitCode, err.error]).toEqual([4, 'backend_unreachable']);
});

const TV = row('den-tv', 'linux-pc', 'unlisted', { commands: ['reload', 'logs', 'screenshot'], vitals: {}, attached: [],
  health: [{ id: 'page', state: 'ok' }, { id: 'tv-link', state: 'failed', detail: 'no answer' }] });
/** A station that answers commands with `answer`, and what it was sent. */
function terminal(answer, status = 200) {
  const sent = [];
  return { sent, fetch: async (url, { method = 'GET', headers = {}, body } = {}) => {
    const { pathname } = new URL(url);
    sent.push({ path: `${method} ${pathname}`, key: headers.Authorization ?? null, body: body && JSON.parse(body) });
    if (method === 'POST') return Response.json(answer, { status });
    if (pathname === '/api/v1/fleet/devices') return Response.json({ ok: true, at: 'now', devices: [TV] });
    return Response.json({ ok: false, error: 'not_a_member' }, { status: 404 });
  }, readFile: () => 'Authorization: Bearer dlsc1~key\n' };
}

it('says how each screen is, with what is wrong first', async () => {
  const { out } = await run('status', terminal());
  expect(out.devices[0]).toMatchObject({ id: 'den-tv', problems: [{ id: 'tv-link', state: 'failed', detail: 'no answer' }] });
  expect((await run('status den-tv', terminal())).out.health).toHaveLength(2);
  expect((await run('status nobody', terminal())).err.error).toBe('not_found');
});

it('works a screen through the station, and says why when it cannot', async () => {
  const done = terminal({ ok: true, state: 'done', result: { healthy: true } });
  expect((await run('reload den-tv --allow-write', { ...done, allowWrite: true })).out).toEqual({ id: 'den-tv', done: 'reload', result: { healthy: true } });
  expect(done.sent).toEqual([{ path: 'POST /api/v1/fleet/den-tv/commands', key: 'Bearer dlsc1~key', body: { action: 'reload', interrupt: false } }]);
  expect((await run('reload den-tv')).err.error).toBe('allow_write_required');
  const busy = terminal({ ok: false, state: 'in_use', reason: 'It is playing A film' }, 409);
  const refused = await run('restart den-tv --allow-write', { ...busy, allowWrite: true });
  expect(refused).toMatchObject({ exitCode: 1, err: { error: 'in_use', reason: 'It is playing A film' } });
  await run('restart den-tv --allow-write --interrupt', { ...busy, allowWrite: true });
  expect(busy.sent.at(-1).body.interrupt).toBe(true);
  expect((await run('sound den-tv', terminal({ ok: false, error: 'operator_required' }, 401))).err.error).toBe('operator_required');
  for (const line of ['volume den-tv', 'volume den-tv loud', 'volume den-tv 101', 'reload', 'screenshot den-tv']) {
    expect((await run(line, { allowWrite: true })).exitCode).toBe(2);
  }
});

it('sends the key only over https or to this computer', async () => {
  const keyAt = async (base) => {
    vi.stubEnv('DSCLI_BACKEND_URL', base);
    const there = terminal({ ok: true, state: 'done', result: { state: 'ok' } });
    await run('sound den-tv', there);
    return there.sent[0].key;
  };
  expect(await keyAt('http://192.0.2.1:3111')).toBeNull();
  expect(await keyAt('https://station.example')).toBe('Bearer dlsc1~key');
});

it('writes a screenshot to a new file, and reads a terminal\'s own log', async () => {
  const writeFile = vi.fn();
  const shot = terminal({ ok: true, state: 'done', result: { type: 'image/jpeg', data: Buffer.from('pic').toString('base64') } });
  expect((await run('screenshot den-tv --out a.jpg', { ...shot, writeFile })).out).toEqual({ id: 'den-tv', type: 'image/jpeg', bytes: 3, out: 'a.jpg' });
  expect(writeFile).toHaveBeenCalledWith('a.jpg', Buffer.from('pic'), { flag: 'wx' });
  const log = terminal({ ok: true, state: 'done', result: ['page is ready', 'asked to reload'] });
  expect((await run('logs den-tv --q READY', log)).out.lines).toEqual(['page is ready']);
});

it('lists what is attached to a station, by its names', async () => {
  const attached = { host: 'den-tv', online: true, equipment: [{ key: 'display:HDMI-A-1', name: 'Projector' }] };
  const there = terminal({ ok: true, state: 'done', result: attached });
  expect((await run('equipment den-tv', there)).out).toEqual(attached);
  expect(there.sent).toHaveLength(1);
});

it('lists what the app on a screen says can be done, and does one', async () => {
  const sent = [];
  const fetch = async (url, { body }) => {
    const { action, params } = JSON.parse(body);
    sent.push([new URL(url).pathname, action, params]);
    if (action === 'controls') return Response.json({ ok: true, state: 'done', result: { on: 'Kite', controls: [{ id: 'cut', label: 'Cut', confirm: true }] } });
    return params.control === 'cut' ? Response.json({ ok: true, state: 'done', result: { done: 'cut' } })
      : Response.json({ ok: false, state: 'failed', error: 'What is on does not offer that now' }, { status: 424 });
  };
  expect((await run('controls den-tv', { fetch })).out).toEqual({ id: 'den-tv', on: 'Kite', controls: [{ id: 'cut', label: 'Cut', confirm: true }] });
  expect((await run('do den-tv cut', { fetch })).err.error).toBe('allow_write_required');
  expect((await run('do den-tv cut --confirm', { fetch, allowWrite: true })).out).toEqual({ id: 'den-tv', done: 'cut' });
  expect((await run('do den-tv fly', { fetch, allowWrite: true })).err.cause).toBe('What is on does not offer that now');
  expect(sent.map(row => row[0]).every(path => path === '/api/v1/fleet/den-tv/commands')).toBe(true);
  expect(sent[1]).toEqual(['/api/v1/fleet/den-tv/commands', 'do', { control: 'cut', confirmed: true }]);
});

it('lists the hardware each device can see, and says in words why an interface cannot be read', async () => {
  const devices = [
    { id: 'den-tv', readAt: null, receivedAt: '2026-01-01T10:00:00.000Z', current: true, interfaces: { usb: { state: 'read', items: [{ key: 'usb:1a2b:0001', name: null }] }, wifi: { state: 'not_readable', reason: 'permission', items: [] } } },
    { id: 'desk-pc', readAt: null, receivedAt: '2026-01-01T08:00:00.000Z', current: false, interfaces: {} }];
  const fetch = vi.fn(async () => Response.json({ ok: true, devices }));
  const { out } = await run('hardware', { fetch });
  expect(new URL(fetch.mock.calls[0][0]).pathname).toBe('/api/v1/fleet/hardware');
  expect(out).toMatchObject({ count: 2, devices: [{ id: 'den-tv' }, { id: 'desk-pc',
    receivedAt: '2026-01-01T08:00:00.000Z', note: 'An old list: it says what was connected at receivedAt, not now' }] });
  expect(out.devices[0]).not.toHaveProperty('note');
  const one = (await run('hardware den-tv', { fetch })).out;
  expect(one.interfaces.wifi).toEqual({ state: 'not_readable', reason: 'The device has no permission to read it', items: [] });
  expect(one.interfaces.usb).toEqual(devices[0].interfaces.usb);
  expect((await run('hardware nobody', { fetch })).err.error).toBe('not_found');
  const refused = await run('hardware', { fetch: async () => Response.json({ ok: false, error: 'operator_required' }, { status: 401 }) });
  expect(refused.err).toMatchObject({ error: 'operator_required', message: expect.stringContaining('DSCLI_KEY_FILE') });
});

it('works a screen as a person would, and refuses what is incomplete before it asks', async () => {
  const sent = [];
  const on = (line, allowWrite = true) => run(line, { allowWrite, fetch: async (url, { body }) => { sent.push(JSON.parse(body)); return Response.json({ ok: true, state: 'done', result: { touched: 'x' } }); } });
  for (const line of ['touch den-tv', 'touch den-tv Play --at 0.5,0.5', 'touch den-tv --at 5,5', 'key den-tv', 'notes den-tv C4', 'screen den-tv dim', 'test']) expect([line, (await on(line)).exitCode]).toEqual([line, 2]);
  expect((await on('touch den-tv Play', false)).err.error).toBe('allow_write_required');
  expect(sent).toEqual([]);
  for (const line of ['touch den-tv Play --hold 800', 'touch den-tv --at 0.5,1 --to 0.5,0', 'notes den-tv 60+64,72', 'screen den-tv off', 'page den-tv']) await on(line);
  expect(sent.map(({ action, params }) => [action, params])).toEqual([
    ['touch', { name: 'Play', ms: 800 }], ['touch', { at: { x: 0.5, y: 1 }, to: { x: 0.5, y: 0 } }],
    ['notes', { notes: [{ note: 60, ms: 450 }, { note: 64, ms: 450 }, { note: 72, at: 600, ms: 450 }] }], ['screen-off', undefined], ['page', {}]]);
});

it('reports hold duration in seconds and checks permission and range before sending', async () => {
  const fetch = vi.fn(async (_url, { body }) => {
    const { action, params, interrupt } = JSON.parse(body);
    expect(action).toBe('hold');
    if (!interrupt && params.seconds === 60) return Response.json({ ok: false, state: 'in_use' });
    return Response.json({ ok: true, state: 'done', result: { heldSeconds: params.seconds } });
  });
  const hold = (flags = '', allowWrite = true) => run('hold den-tv ' + flags, { allowWrite, fetch });
  expect((await hold('', false)).err.error).toBe('allow_write_required');
  for (const minutes of [0, 61]) expect((await hold('--minutes ' + minutes)).err.error).toBe('invalid_number');
  expect(fetch).not.toHaveBeenCalled();
  expect((await hold('--minutes 1')).err.error).toBe('in_use');
  for (const [flags, heldSeconds] of [['', 600], ['--minutes 1 --interrupt', 60], ['--minutes 60', 3600], ['--end', 0]]) {
    expect(await hold(flags)).toMatchObject({ exitCode: 0, out: { id: 'den-tv', heldSeconds } });
  }
});

it('looks at, moves and loads a page, and refuses what is incomplete before it asks', async () => {
  const sent = [], writeFile = vi.fn();
  const results = { page: { text: 'Hi', controls: [], has: ['x'] }, screenshot: { type: 'image/jpeg', data: 'eA==' }, measure: { fps: 60 } };
  const on = (line, allowWrite = true, more = {}) => run(line, { allowWrite, writeFile, ...more, answersFrom: () => ({ '/api/v1/a': 1 }),
    fetch: async (_url, { body }) => { const asked = JSON.parse(body); sent.push(asked); return Response.json({ ok: true, state: 'done', result: results[asked.action] ?? {} }); } });
  for (const line of ['see gym /x', 'see gym --out a.jpg', 'eval gym', 'move gym gearbox', 'move gym gearbox shift --value {', 'state gym a b', 'load gym', 'load gym /x --times 900', 'measure gym --for 60', 'watch']) expect([line, (await on(line)).exitCode]).toEqual([line, 2]);
  expect((await on('see gym /x --out a.jpg', false)).err.error).toBe('allow_write_required');
  expect(sent).toEqual([]);
  expect((await on('see gym /x --out a.jpg --answers f.json')).out).toMatchObject({ id: 'gym', out: 'a.jpg', kept: false });
  expect(sent[0]).toMatchObject({ action: 'open', params: { path: '/x', rehearse: true, answers: { '/api/v1/a': 1 } } });
  expect([sent.at(-1).action, writeFile.mock.calls[0][0]]).toEqual(['home', 'a.jpg']);
  sent.length = 0;
  for (const line of ['state gym', 'state gym gearbox', 'move gym gearbox shift --value 3', 'eval gym 1+1', 'measure gym --for 9', 'home gym']) await on(line);
  expect(sent.map(({ action, params }) => [action, params])).toEqual([['state', {}], ['state', { machine: 'gearbox' }], ['move', { machine: 'gearbox', move: 'shift', value: 3 }],
    ['eval', { js: '1+1' }], ['measure', { seconds: 9 }], ['home', undefined]]);
  const lines = [];
  expect((await on('load gym /x --times 1', true, { stderr: { write: line => lines.push(line) } })).out).toMatchObject({ ok: true, opened: 1 });
  expect(lines).toEqual([expect.stringContaining('60 fps')]);
});

describe('notes for a device whose keyboard reaches its page over the station bus', () => {
  const unsupported = { ok: false, state: 'unsupported', commands: ['page', 'key', 'touch'] };
  const setup = (answer = unsupported) => {
    const sent = [], waits = [], opened = [], commands = [];
    const bus = { open: vi.fn(async (url, { headers }) => { opened.push({ url, headers }); return { send: text => sent.push(JSON.parse(text)), close: vi.fn() }; }),
      wait: async ms => { waits.push(ms); } };
    const fetch = async (url, options = {}) => {
      if (new URL(url).pathname.endsWith('/commands')) { commands.push(JSON.parse(options.body)); return Response.json(answer); }
      return Response.json({ ok: true, at: 'now', devices: DEVICES });
    };
    const on = (line, more = {}) => run(line, { allowWrite: true, fetch, bus, readFile: () => 'operator-key\n', ...more });
    return { sent, waits, opened, commands, bus, on };
  };
  const shape = (event, note, velocity) => ({ source: 'piano', topic: 'midi', type: 'note', timestamp: expect.any(String), data: { event, note, velocity } });

  it('sends one note as a press and a release on the midi topic, held 450 ms', async () => {
    const { sent, waits, opened, on } = setup();
    expect(await on('notes desk-pc 96')).toMatchObject({ exitCode: 0, out: { id: 'desk-pc' } });
    expect(sent).toEqual([shape('note_on', 96, 90), shape('note_off', 96, 0)]);
    expect(Date.parse(sent[0].timestamp)).not.toBeNaN();
    expect(waits).toEqual([450]);
    expect(opened).toEqual([{ url: 'ws://localhost:3111/ws', headers: { Authorization: 'Bearer operator-key' } }]);
  });

  it('times chords and sequences as the Android path does: together, then 600 ms on', async () => {
    const { sent, waits, on } = setup();
    await on('notes desk-pc 60+64,72');
    expect(sent.map(({ data }) => [data.event, data.note])).toEqual([['note_on', 60], ['note_on', 64], ['note_off', 60], ['note_off', 64], ['note_on', 72], ['note_off', 72]]);
    expect(waits).toEqual([450, 150, 450]);
  });

  it('asks the station first, and does not touch the bus for a device that takes notes', async () => {
    const { sent, bus, commands, on } = setup({ ok: true, state: 'done', result: { notes: 1 } });
    expect((await on('notes desk-pc 96')).out).toMatchObject({ id: 'desk-pc', notes: 1 });
    expect(commands[0].action).toBe('notes');
    expect([sent, bus.open.mock.calls]).toEqual([[], []]);
  });

  it('leaves a device that is not a Linux terminal to say it does not take notes', async () => {
    const { bus, on } = setup();
    const refused = await on('notes den-tv 96');
    expect(refused).toMatchObject({ exitCode: 1, err: { error: 'unsupported' } });
    expect(bus.open).not.toHaveBeenCalled();
  });

  it('needs --allow-write and the device-operator key, and sends nothing without them', async () => {
    const { bus, on } = setup();
    expect((await on('notes desk-pc 96', { allowWrite: false })).err.error).toBe('allow_write_required');
    expect((await on('notes desk-pc 96', { readFile: () => { throw new Error('no file'); } })).err.error).toBe('operator_required');
    expect(bus.open).not.toHaveBeenCalled();
  });

  it('is the same for a test file\'s screen(id).notes([...])', async () => {
    const { sent, waits, on } = setup();
    let sendNotes;
    await on('test tests/devices/none.mjs', { stationBrowser: () => ({ open: vi.fn(), close: async () => {} }),
      runDeviceTest: async ({ send }) => { sendNotes = send; return { ok: true }; } });
    await sendNotes('desk-pc', 'notes', { params: { notes: [{ note: 96, ms: 450, velocity: 70 }, { note: 91, at: 600, ms: 450, velocity: 70 }] }, interrupt: false });
    expect(sent.map(({ data }) => [data.event, data.note, data.velocity])).toEqual([['note_on', 96, 70], ['note_off', 96, 0], ['note_on', 91, 70], ['note_off', 91, 0]]);
    expect(waits).toEqual([450, 150, 450]);
  });
});
