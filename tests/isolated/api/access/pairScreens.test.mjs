// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, onTestFinished } from 'vitest';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { pairableScreens, sharedScreenGrants } from '#apps/auth/sharedScreen.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { station } from '../../../../__platforms/linux/terminal/station.mjs';
import { pairScreens } from '../../../../tools/cli/pair-screens.cli.mjs';
import { createScreenKeys, main } from '../../../../tools/cli/screen-key.cli.mjs';

const origin = 'https://station.example';
let root, now, keys, server, cookies, commands, logs, terminal;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dayside-screen-key-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  now = 1_800_000_000_000;
  const dataService = { household: { resolvePath: (path, household) => join(root, household, path) } };
  keys = createScreenKeys({ dataService, householdId: 'home', screens: () => ['den', 'hall'], clock: () => now });
  // The running server is another process: it shares only the files.
  server = new ServiceCredentialRegistry({ repository: new YamlServiceCredentialStore({ dataService, householdIds: () => ['home'] }),
    secrets: new NodeServiceCredentialSecrets(), now: () => now, runManagementAuthorized: (_request, effect) => effect() });
  cookies = [];
  commands = [];
  logs = [];
  terminal = display('den');
});

const display = name => station({ origin, file: join(root, name + '.json'), clock: () => now, setCookie: async cookie => { cookies.push(cookie); },
  fetch: async (url, { body }) => {
    const method = url.endsWith('/challenge') ? 'stationChallenge' : 'stationSession';
    const answer = await server[method]({ ...JSON.parse(body), householdId: 'home' });
    return { ok: Boolean(answer), status: answer ? 200 : 401, json: async () => answer };
  } });

/** Stands in for ssh and adb: what they are asked is kept, and the real halves answer. */
async function run(command, args) {
  commands.push([command, ...args]);
  if (args.includes('tools/cli/screen-key.cli.mjs')) {
    let stdout = '';
    await main(args.slice(args.indexOf('tools/cli/screen-key.cli.mjs') + 1), { keys, output: { write: text => { stdout += text; } } });
    return { stdout };
  }
  if (command.endsWith('.app/Contents/MacOS/StationMenu')) {
    const [, action, id, householdId, credentialId] = args;
    if (id) expect(id).toBe('den');
    return { stdout: JSON.stringify(await terminal[action]({ householdId, credentialId })) };
  }
  if (command === 'ssh') {
    const [, body, action] = /-d '(.*)' http:\/\/terminal\/station\/(\w+)$/.exec(args.at(-1));
    return { stdout: JSON.stringify(await terminal[action](JSON.parse(body))) };
  }
  const extra = name => args[args.indexOf(name) + 1];
  const answers = {
    CHECK: async () => (await terminal.check()).paired && 'paired', OFFER: async () => terminal.offer().publicKey,
    ACCEPT: async () => (await terminal.accept({ householdId: extra('household'), credentialId: extra('credential') })).paired && 'paired',
  };
  const answer = await answers[extra('-a').split('.').at(-1)]();
  return { stdout: `Broadcasting: Intent\nBroadcast completed: result=${answer ? 1 : 0}${answer ? `, data="${answer}"` : ''}\n` };
}
const fleet = screens => ({ server: ['ssh', 'home', 'docker', 'exec', 'station'], screens });
const pair = (screens, options) => pairScreens({ fleet: fleet(screens), run, log: line => logs.push(line), ...options });
const shown = async () => (await server.verifyStation(cookies.at(-1).value, 'home'))?.id ?? null;

it.each([['ssh', { ssh: 'den.example' }], ['adb', { adb: '192.0.2.4:5555', package: 'com.example.screen' }],
  ['this Mac', { mac: '/Users/pat/Applications/Den Mac.app' }]])(
  'pairs a screen over %s with no code, and leaves one that works alone', async (_name, how) => {
    expect(await pair({ den: { ...how, areas: 'media,home:use' } })).toEqual([]);
    expect(await shown()).toBe('den');
    expect(cookies[0]).toMatchObject({ name: '__Host-dayside_station', secure: true, httpOnly: true, sameSite: 'strict', path: '/' });
    expect(await keys.list()).toEqual([{ id: 'den', credentialId: 'screen.den', areas: [{ id: 'media', act: false }, { id: 'home', act: true }] },
      { id: 'hall', credentialId: null, areas: [] }]);
    expect((await server.stations({ householdId: 'home', ids: ['den'] }))[0].pairing).toEqual({ at: now, how: 'installer' });
    // The private key stays in the screen's own file.
    const file = join(root, 'den.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).toContain('PRIVATE KEY');
    expect(JSON.stringify(commands)).not.toContain('PRIVATE');
    await pair({ den: how });
    expect(logs).toEqual(['den: paired', 'den: already paired']);
  });

it('brings a wiped screen back with the areas it had, and ends the old copy', async () => {
  await pair({ den: { ssh: 'den.example', areas: 'media' } });
  const old = cookies.at(-1).value;
  terminal = display('den-after-wipe');
  await pair({ den: { ssh: 'den.example' } });
  expect(await shown()).toBe('den');
  expect((await keys.list())[0].areas).toEqual([{ id: 'media', act: false }]);
  expect(await server.verifyStation(old, 'home')).toBeNull();
});

it('keeps working after an administrator changes its areas, and stops when removed', async () => {
  await pair({ den: { ssh: 'den.example', areas: 'media' } });
  await server.changeStation({ ctx: { householdId: 'home', actor: { kind: 'account', id: 'pat' } }, householdId: 'home', id: 'den', expectedVersion: 1, grants: sharedScreenGrants('den', [{ id: 'home', act: false }]) });
  expect(await terminal.check()).toEqual({ paired: true });
  await keys.remove('den');
  expect(await terminal.check()).toEqual({ paired: false });
});

it('keeps the old pairing when the new one does not go through', async () => {
  await pair({ den: { ssh: 'den.example', areas: 'media' } });
  terminal.offer();
  await expect(terminal.accept({ householdId: 'home', credentialId: 'screen.hall' })).rejects.toThrow('refused');
  expect(await terminal.check()).toEqual({ paired: true });
});

it('names what failed, carries on, and sends no unchecked text to a shell', async () => {
  const failed = await pair({ den: { ssh: 'den.example' }, attic: { ssh: 'attic.example', areas: 'media' }, 'a;b': { ssh: 'x' }, bad: { ssh: 'x; reboot' },
    odd: { ssh: 'x', areas: "media';" }, hall: { ssh: 'hall.example', areas: 'media' } });
  expect(failed).toEqual(['den', 'attic', 'a;b', 'bad', 'odd']);
  expect(logs.join('\n')).toMatch(/den: failed, Choose what this screen may show/);
  expect(logs.join('\n')).toMatch(/attic: failed, No screen named attic/);
  expect(logs.at(-1)).toBe('hall: paired');
  expect(JSON.stringify(commands)).not.toMatch(/reboot|a;b|media'/);
});

// Dispatch in a browser on this computer. What the extension does is played here; share.runtime.test.mjs runs the real one.
const us = 'chrome-extension://' + 'a'.repeat(32);
const dispatchFolder = (name = 'Dayside Dispatch') => {
  const folder = mkdtempSync(join(tmpdir(), 'dispatch-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ name }));
  return folder;
};
const begin = (folder, options) => {
  const asked = [];
  const done = pairScreens({ fleet: { server: ['server'], screens: { study: { chrome: folder } } }, log: line => logs.push(line), wait: 5000,
    run: async (_, args) => { asked.push(args); return { stdout: '{"householdId":"home","credentialId":"browser.study"}' }; }, ...options });
  return { asked, done };
};
const installerOf = async folder => {
  while (!existsSync(join(folder, 'pair.json'))) await new Promise(next => { setTimeout(next, 5); });
  return JSON.parse(readFileSync(join(folder, 'pair.json'))).installer;
};
const tell = (url, body, from = us) => fetch(url, { method: 'POST', headers: { Origin: from }, body: JSON.stringify(body) });

it('pairs Dispatch in a browser here, and leaves nothing beside its files', async () => {
  const folder = dispatchFolder(), { asked, done } = begin(folder), url = await installerOf(folder);
  expect(new URL(url).hostname).toBe('127.0.0.1');
  // A web page can reach the port, but is not the extension and does not know the path.
  expect((await tell(url, { publicKey: 'x' }, 'https://evil.test')).status).toBe(404);
  expect((await tell(new URL('/', url), { publicKey: 'x' })).status).toBe(404);
  const publicKey = 'A'.repeat(120);
  expect(await (await tell(url, { publicKey })).json()).toEqual({ householdId: 'home', credentialId: 'browser.study', id: 'study' });
  await tell(url, { paired: true });
  expect(await done).toEqual([]);
  expect(asked[0]).toEqual(expect.arrayContaining(['pair', 'study', '--key', publicKey]));
  expect(existsSync(join(folder, 'pair.json'))).toBe(false);
});

it('leaves a Dispatch that already signs in alone, and pairs it again only when asked', async () => {
  const folder = dispatchFolder(), first = begin(folder);
  expect(await (await tell(await installerOf(folder), { works: true })).json()).toEqual({ again: false });
  expect(await first.done).toEqual([]);
  expect(first.asked).toEqual([]);
  const second = begin(folder, { again: true }), url = await installerOf(folder);
  expect(await (await tell(url, { works: true })).json()).toEqual({ again: true });
  await tell(url, { publicKey: 'B'.repeat(120) });
  await tell(url, { paired: false });
  expect(await second.done).toEqual(['study']);
});

it('gives up when nobody opens Dispatch, and refuses a folder that holds something else', async () => {
  const folder = dispatchFolder();
  expect(await begin(folder, { wait: 30 }).done).toEqual(['study']);
  expect(existsSync(join(folder, 'pair.json'))).toBe(false);
  expect(await begin(dispatchFolder('Other')).done).toEqual(['study']);
  expect(logs.join()).toMatch(/nobody opened Dispatch in time.*does not hold Dayside Dispatch/);
});

it('offers somebody’s own browser for pairing without making it a screen, and no owned phone, speaker or TV', () => {
  const devices = {
    dispatch: { type: 'browser', owner: 'pat', name: 'Dispatch' }, laptop: { type: 'computer', owner: 'pat' }, wall: { type: 'browser', content_control: {} },
    nobodys: { type: 'browser' }, phone: { type: 'phone', owner: 'pat', content_control: {} }, speaker: { type: 'speaker', owner: 'pat', fleet: true }, tv: { type: 'android-tv', owner: 'pat' },
  };
  expect(pairableScreens({ devices }).map(row => row.id)).toEqual(['dispatch', 'laptop', 'wall']);
});
