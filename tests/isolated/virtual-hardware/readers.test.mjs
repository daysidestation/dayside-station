// @vitest-environment node
// What is scanned, tapped and touched, followed through the server's own handlers
// with the demo's own settings: scan rules, trigger files, people and media labels.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BarcodeFirmwareGateway, OmrFirmwareGateway } from '#adapters/hardware/firmware/EventBusFirmwareRelayGateways.mjs';
import { createBarcodeRelay } from '#apps/hardware/barcodeRelay.mjs';
import { createOmrRelay } from '#apps/hardware/omrRelay.mjs';
import { createNfcTapIngress } from '#composition/modules/nfcTapIngress.mjs';
import { createScanDispatch } from '#composition/modules/scanDispatch.mjs';
import { ContentDispatcher } from '../../../__capabilities/device-dispatch/server/application/ContentDispatcher.mjs';
import { createLearnerActions } from '../../../__capabilities/device-dispatch/server/application/learnerActions.mjs';
import { createTriggerApiRouter } from '../../../__capabilities/device-dispatch/server/composition/triggerApi.mjs';
import { FitnessIdentityChannel } from '../../../__app_modules/wellness/fitness/server/adapters/eventbus/FitnessIdentityChannel.mjs';
import { normalizeScaleNutribotConfig } from '../../../__app_modules/wellness/health/server/scale-config.mjs';
import { ApplyScanToComposition } from '../../../__app_modules/wellness/health/server/application/nutrition/usecases/ApplyScanToComposition.mjs';
import { createIdentityRelay } from '../../../__app_modules/wellness/fitness/server/application/identityRelay.mjs';
import { EmergencyLockdownService } from '../../../__app_modules/wellness/fitness/server/application/services/EmergencyLockdownService.mjs';
import { configFor, demoFile, demoSettings, quiet, virtualHouse } from './virtualHouse.mjs';

const noLog = { append: async () => {}, record: async () => {} };
const errors = [];
const logger = { ...quiet, error: (event, data) => errors.push([event, data]), child: () => logger };
let house; let trigger; let calls; let relays; let identity;

beforeEach(async () => {
  errors.length = 0;
  calls = { food: [], scale: [], tv: [], cards: [], school: [], people: [] };
  const learnerActions = createLearnerActions({ logger: quiet });
  learnerActions.register('print-agenda', async ({ learnerId, location }) => { calls.cards.push({ learnerId, location }); return { status: 'agenda_printed' }; });
  const wakeAndLoadService = { execute: async (device, query) => { calls.tv.push([device, query]); return { ok: true }; } };
  const files = { 'triggers/sources': 'triggers/sources', 'triggers/bindings/nfc/cards': 'triggers/bindings/nfc/cards' };
  const loadFile = (name) => (files[name.replace(/\.yml$/, '')] ? demoFile(`data/household/${name.replace(/\.yml$/, '')}.example.yml`) : null);
  trigger = createTriggerApiRouter({
    deviceServices: { deviceService: { get: () => null } }, wakeAndLoadService, haGateway: null, loadFile, saveFile: () => {},
    listDir: (name) => (name === 'triggers/bindings/nfc' ? ['cards.yml'] : []), learnerActions,
    contentIdResolver: { resolve: (id) => ({ id }) }, broadcast() {}, logger,
    contentDispatcher: new ContentDispatcher({ screenBroadcast() {}, loadFallback: (screen, query) => wakeAndLoadService.execute(`screen ${screen}`, query), logger: quiet }),
  });
  const readers = { 'study-omr': 'study' };
  house = await virtualHouse({ cards: () => ({ readers, ...trigger.triggerConfig.nfc }) });
  const { eventBus } = house;
  const relay = demoFile('data/household/hardware/barcode/relay.example.yml');
  const scale = Object.fromEntries(['setDensity', 'setContainer', 'endPlacement', 'clear', 'undo', 'commitNowFor'].map((name) => [name, (...said) => { calls.scale.push([name, ...said]); return true; }]));
  const applyScanToComposition = new ApplyScanToComposition({
    store: { ...scale, read: () => 'what was weighed' }, config: normalizeScaleNutribotConfig(house.settings.scales, { logger: quiet }), logger: quiet,
  });
  const dispatch = createScanDispatch({
    schoolLifecycle: { handlesCode: (code) => code.startsWith('sch:'), handleScan: async (scan) => calls.school.push(scan) },
    schoolCalcResultImporter: null, triggerDispatchService: trigger.triggerDispatchService,
    relayInstances: relay.relays, relayConfig: relay, applyScanToComposition, getObservationService: () => scale,
    getLogFoodFromUPC: () => ({ execute: async ({ userId, upc }) => calls.food.push({ userId, upc }) }),
    nutribotIdentity: { defaultUserId: () => null, conversationIdFor: () => null }, screenNames: ['living-room'], urlRules: [], logger: quiet, barcodeLogger: quiet,
  });
  relays = [
    createBarcodeRelay({ relayGateway: new BarcodeFirmwareGateway({ eventBus, defaultDevice: 'barcode-relay', defaultRoute: 'content' }), dayLog: noLog, logger: quiet, onScan: dispatch.handleScan }),
    createOmrRelay({ relayGateway: new OmrFirmwareGateway({ eventBus, config: demoFile('data/household/hardware/omr/readers.example.yml') }), dayLog: noLog, logger: quiet }),
    createNfcTapIngress({ eventBus, topics: ['omr'], triggerDispatchService: trigger.triggerDispatchService, readerLocations: readers, logger: quiet }),
  ];
  const profiles = configFor(demoSettings()).getAllUserProfiles();
  // Wired as the gym is where there is no Home Assistant, which this layer refuses.
  identity = createIdentityRelay({
    identityChannel: new FitnessIdentityChannel({ eventBus }), userService: { getAllProfiles: () => profiles },
    loadFitnessConfig: () => house.settings.fitness, logger: quiet,
  });
  eventBus.subscribe('fitness.identity.detected', (message) => calls.people.push(message));
});
afterEach(() => { for (const each of relays) each?.dispose?.(); return house.close(); });
const run = (device, action, values) => { const answer = house.hardware.run({ device, action, values }); expect(answer.refused).toBeUndefined(); return answer; };
const settle = () => new Promise((done) => setTimeout(done, 20));
const options = (id) => house.device(id).actions.flatMap(({ values }) => values).flatMap((value) => value.options ?? []);

it('lists the scanners, the reader and the fingers the household has', () => {
  const names = house.hardware.state().devices.filter(({ place }) => place === 'Scanners and cards').map(({ name }) => name);
  expect(names).toEqual(["Barcode scanner: Olive's phone", "Barcode scanner: Popeye's phone", 'Card reader in the study', 'Fingerprint reader']);
  expect(options('cards-study-omr').map(({ label }) => label)).toEqual(["Robin's card", "Mickey's card", 'Music Box sticker']);
  expect(options('fingerprint-reader').map(({ label }) => label)).toContain("Olive's finger");
  expect(errors).toEqual([]);
});

describe('a barcode scanner', () => {
  it('puts a food in the food log of the person whose phone it is', async () => {
    run('scanner-phone-scanner-1', 'food', { code: '2000000000114' });
    run('scanner-phone-scanner-2', 'food', { code: '2000000000114' });
    await settle();
    expect(calls.food).toEqual([{ userId: 'olive', upc: '2000000000114' }, { userId: 'popeye', upc: '2000000000114' }]);
    expect(house.hardware.state().recent[0].text).toBe("Barcode scanner: Popeye's phone: scanned Can of spinach");
  });

  it('offers only foods the demo knows, by name and code', () => {
    const foods = demoFile('content/health/foods.yml');
    const labels = demoSettings()['virtual-devices'].labels.filter(({ reads, code }) => reads === 'food' && /^\d+$/.test(code));
    expect(labels.map(({ name, code }) => [name, code])).toEqual(Object.entries(foods).filter(([, { barcode }]) => barcode).map(([name, { barcode }]) => [name, barcode]));
  });

  it('says with the cards on the fridge what is on the kitchen scale', async () => {
    for (const code of ['dl:190', 'rs:done']) { run('scanner-phone-scanner-1', 'food', { code }); await settle(); }
    expect(calls.scale).toEqual([['setDensity', 'kitchen-scale', 5], ['endPlacement', 'kitchen-scale'], ['commitNowFor', 'kitchen-scale', 'what was weighed']]);
    expect(Object.keys(house.settings.scales.scales)).toContain('kitchen-scale');
    expect(calls.food).toEqual([]);
  });

  it('plays each media label on the TV', async () => {
    const labels = demoSettings()['virtual-devices'].labels.filter(({ reads }) => reads === 'media');
    for (const { code } of labels) run('scanner-phone-scanner-1', 'media', { code });
    await settle();
    expect(calls.tv).toEqual(labels.map(({ code }) => ['screen living-room', { play: code.replace(/^play:/, '') }]));
  });

  it('hands a School code to School', async () => {
    run('scanner-phone-scanner-1', 'code', { code: 'sch:23456789ABCDEFGH' });
    await settle();
    expect(calls.school).toEqual([{ code: 'sch:23456789ABCDEFGH', device: 'phone-scanner-1' }]);
  });
});

it("a learner's card prints that learner's agenda, and a sticker plays on the TV", async () => {
  const [robin, , sticker] = options('cards-study-omr');
  run('cards-study-omr', 'tap', { card: robin.id });
  await settle();
  expect(calls.cards).toEqual([{ learnerId: 'robin', location: 'study' }]);
  run('cards-study-omr', 'tap', { card: sticker.id });
  await settle();
  expect(calls.tv).toEqual([['living-room-tv', expect.objectContaining({ play: 'program:music-box' })]]);
});

it('a finger is recognized as its person, with what that person may do', async () => {
  run('fingerprint-reader', 'touch', { person: 'olive' });
  run('fingerprint-reader', 'touch', { person: 'mickey' });
  await settle();
  expect(calls.people.map(({ userId, matched }) => [userId, matched])).toEqual([['olive', true], ['mickey', true]]);
  expect(calls.people[1].authz.admin).toBe(false);
});

it('a disconnected reader reads nothing', async () => {
  for (const [id, action, values] of [['scanner-phone-scanner-1', 'food', { code: '2000000000114' }], ['fingerprint-reader', 'touch', { person: 'olive' }]]) {
    house.hardware.setFault({ device: id, fault: 'disconnected' });
    run(id, action, values);
  }
  await settle();
  expect([calls.food, calls.people]).toEqual([[], []]);
});

it('cannot lock the gym, however often a finger nobody knows touches the reader', async () => {
  const signs = [];
  for (const topic of ['fitness.emergency.ceremony', 'fitness.emergency.locked']) house.eventBus.subscribe(topic, () => signs.push(topic));
  for (let touch = 0; touch < 6; touch += 1) run('fingerprint-reader', 'touch', { person: 'nobody' });
  await settle();
  // The question is asked once, on the gym's own screen, and goes away by itself.
  expect(signs).toEqual(['fitness.emergency.ceremony']);
  const gym = new EmergencyLockdownService({ access: { consumeCommitAuthorization: () => ({ userId: identity.consumeArmedCommit()?.userId ?? 'olive' }) }, logger: quiet });
  expect(await gym.commit('home')).toEqual({ kind: 'unavailable' });
  expect(await gym.current()).toEqual({ locked: false });
});
