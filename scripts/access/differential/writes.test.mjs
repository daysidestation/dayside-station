import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { YamlGamingDefinitionStore } from '../../../__app_modules/games/party-games/server/adapters/persistence/YamlGamingDefinitionStore.mjs';
import { GamingApplication } from '../../../__app_modules/games/party-games/server/application/runtime/GamingApplication.mjs';
import { HouseholdMixSettings } from '../../../__capabilities/audio-mix/server/adapters/HouseholdMixSettings.mjs';
import { YamlMixStateRepository } from '../../../__capabilities/audio-mix/server/adapters/YamlMixStateRepository.mjs';
import { DeviceMixAccess } from '../../../__capabilities/audio-mix/server/application/DeviceMixAccess.mjs';
import { ApplyMixCommand } from '../../../__capabilities/audio-mix/server/application/usecases/ApplyMixCommand.mjs';
import { GetDeviceMix } from '../../../__capabilities/audio-mix/server/application/usecases/GetDeviceMix.mjs';
import { diceRuleModule } from '../../../__capabilities/gaming/portable/rulesets/dice/index.mjs';
import { YamlGamingExperienceManifestStore } from '../../../__capabilities/gaming/server/adapters/persistence/YamlGamingExperienceManifestStore.mjs';
import { createGamingSessionRuntime } from '../../../__capabilities/gaming/server/composition/session-runtime.mjs';
import { CALLERS, people } from './callers.mjs';
import { exitCode } from './compare.mjs';
import { compareOwnSet, readOwnSet } from './ownSet.mjs';
import { requests as main } from './requests.mjs';
import { requests as targets } from './targets.mjs';
import { prepare, requests } from './writes.mjs';

const byId = id => requests.find(row => row.id === id);
const mixes = method => requests.filter(row => row.path.endsWith('/mix') && row.method === method);
const deviceOf = row => row.path.split('/')[2];
let data;
beforeEach(() => {
  data = join(mkdtempSync(join(tmpdir(), 'dayside-writes-')), 'data');
  mkdirSync(join(data, 'household/hardware'), { recursive: true });
  // As callers.mjs leaves it: JSON in a .yml file, with screens the set must not lose.
  writeFileSync(join(data, 'household/hardware/devices.yml'), JSON.stringify({ devices: { 'screen-media': { type: 'screen', fleet: true } } }));
  prepare({ data });
});
afterEach(() => rmSync(join(data, '..'), { recursive: true, force: true }));

it('exports exactly the eight mix and game requests, with a separate screen for each mix', () => {
  const change = { channel: 'master', level: 20 };
  const game = { definition_id: 'dice:ready-dice', surface_id: 'ready-surface' };
  expect(readOwnSet({ requests, prepare }, CALLERS).requests).toEqual([
    { id: 'audio-mix.member.get.target', as: 'member', method: 'GET', path: '/device/ready-mix-member-get/mix' },
    { id: 'audio-mix.child.get.target', as: 'child', method: 'GET', path: '/device/ready-mix-child-get/mix' },
    { id: 'audio-mix.anonymous.get.target', as: 'anonymous', method: 'GET', path: '/device/ready-mix-anonymous-get/mix' },
    { id: 'audio-mix.member.put.target', as: 'member', method: 'PUT', path: '/device/ready-mix-member-put/mix', body: change },
    { id: 'audio-mix.anonymous.put.target', as: 'anonymous', method: 'PUT', path: '/device/ready-mix-anonymous-put/mix', body: change },
    { id: 'gaming-sessions.member.target', as: 'member', method: 'POST', path: '/gaming/sessions',
      body: { ...game, participants: [{ id: people.member.id }] } },
    { id: 'gaming-sessions.anonymous.target', as: 'anonymous', method: 'POST', path: '/gaming/sessions',
      body: { ...game, participants: [] } },
    { id: 'gaming-sessions.owner.target', as: 'owner', method: 'POST', path: '/gaming/sessions',
      body: { ...game, participants: [] } },
  ]);
  const others = new Set([...main, ...targets].map(row => row.id));
  expect(requests.filter(row => others.has(row.id))).toEqual([]);
  const screens = [...mixes('GET'), ...mixes('PUT')].map(deviceOf);
  expect(screens).toHaveLength(5);
  expect(new Set(screens).size).toBe(5);
});

it.each([
  ['allow', 1],
  ['refuse', 0],
])('an owner forecast of %s against a scoped 403 exits %i', (verdict, expected) => {
  const id = 'gaming-sessions.owner.target';
  const result = compareOwnSet({
    legacy: [{ id, status: 201, verdict }],
    enforcing: [{ id, status: 403 }],
  });
  expect(exitCode(result)).toBe(expected);
});

const devices = () => yaml.load(readFileSync(join(data, 'household/hardware/devices.yml'), 'utf8'));
function mixParts() {
  const settings = new HouseholdMixSettings({ configService: { getHouseholdAppConfig: () => null, getHouseholdDevices: devices } });
  const access = new DeviceMixAccess({ settings, repository: new YamlMixStateRepository({ basePath: join(data, 'household/state/audio-mix') }) });
  const publisher = { changed: vi.fn(), refused: vi.fn() };
  return { publisher, get: new GetDeviceMix({ access }), apply: new ApplyMixCommand({ access, publisher, logger: {} }) };
}
const savedMix = row => join(data, `household/state/audio-mix/devices/${deviceOf(row)}.yml`);

it('keeps the screens that were there', () => {
  expect(devices().devices['screen-media']).toEqual({ type: 'screen', fleet: true });
});

it('gives every reader a screen with a mix, and the first look saves it', async () => {
  const { get, publisher } = mixParts();
  for (const row of mixes('GET')) {
    expect(existsSync(savedMix(row))).toBe(false);
    expect(await get.execute({ deviceId: deviceOf(row) })).toMatchObject({ ok: true });
    expect(existsSync(savedMix(row))).toBe(true);
  }
  expect(publisher.changed).not.toHaveBeenCalled();
});

it('sends a change the mix accepts, and it reaches that one screen', async () => {
  const { apply, publisher } = mixParts();
  const [first, second] = mixes('PUT');
  expect(await apply.execute({ deviceId: deviceOf(first), value: first.body })).toMatchObject({ ok: true });
  expect(publisher.changed).toHaveBeenCalledTimes(1);
  expect(publisher.changed.mock.calls[0][0]).toMatchObject({ deviceId: deviceOf(first) });
  expect(existsSync(savedMix(second))).toBe(false);
});

it('answers both runs from the same files: a second start reads and changes the saved mix again', async () => {
  const [read] = mixes('GET');
  const [change] = mixes('PUT');
  // Each mixParts() is a new start of the server on the installation the first one left behind.
  for (let start = 0; start < 2; start += 1) {
    const { get, apply, publisher } = mixParts();
    expect(await get.execute({ deviceId: deviceOf(read) })).toMatchObject({ ok: true });
    expect(await apply.execute({ deviceId: deviceOf(change), value: change.body })).toMatchObject({ ok: true });
    expect(publisher.refused).not.toHaveBeenCalled();
    const seen = await get.execute({ deviceId: deviceOf(change) });
    expect(seen.view.channels.master).toMatchObject({ level: change.body.level });
  }
});

let issued = 0;
function games() {
  const gaming = join(data, 'household/gaming');
  const definitions = new YamlGamingDefinitionStore({ definitionsDir: join(gaming, 'games'), archiveDir: join(gaming, 'definitions') });
  const ruleModules = [diceRuleModule];
  const { coordinator } = createGamingSessionRuntime({ definitions, snapshotsDir: join(gaming, 'snapshots'), journalsDir: join(gaming, 'journals'),
    rulesets: ruleModules, clock: { now: () => new Date(Date.UTC(2030, 0, 5)) },
    createIds: () => ({ session: () => 'session:sample-' + (issued += 1), command: () => 'cmd:sample-' + (issued += 1), seed: () => 7 }) });
  return new GamingApplication({ coordinator, definitions, ruleModules, manifestStore: new YamlGamingExperienceManifestStore({ manifestsDir: join(gaming, 'manifests') }) });
}
const gameSample = as => byId(`gaming-sessions.${as}.target`);
const start = (row, viewer) => games().createSession({ definitionId: row.body.definition_id, surfaceId: row.body.surface_id,
  participants: row.body.participants, seats: [], setup: {}, viewer });

it.each([
  ['owner', { role: 'host', participant_id: people.owner.id }], ['anonymous', { role: 'host', participant_id: null }],
  ['member', { role: 'participant', participant_id: people.member.id }], ['member', { role: 'host', participant_id: people.member.id }],
])('starts the installed game for %s as %j', async (as, viewer) => {
  const started = await start(gameSample(as), viewer);
  expect(started.header).toMatchObject({ ruleset: { id: 'dice' }, launch: { surface_id: 'ready-surface' } });
});

it('is still refused by the game when a person without the host role names somebody else', async () => {
  const row = byId('gaming-sessions.member.target');
  const other = { ...row, body: { ...row.body, participants: [{ id: people.child.id }] } };
  await expect(start(other, { role: 'participant', participant_id: people.member.id })).rejects.toMatchObject({ code: 'authorization_denied' });
});

it('starts one game after another on the surface, also after a restart, each with an id of its own', async () => {
  const viewers = { owner: { role: 'host', participant_id: people.owner.id }, member: { role: 'participant', participant_id: people.member.id },
    anonymous: { role: 'host', participant_id: null } };
  const ids = [];
  // start() builds the runtime anew each time, on the same files.
  for (let run = 0; run < 2; run += 1) {
    for (const [as, viewer] of Object.entries(viewers)) ids.push((await start(gameSample(as), viewer)).header.session_id);
  }
  expect(new Set(ids).size).toBe(6);
});
