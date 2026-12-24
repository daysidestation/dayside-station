// The demo household around its virtual devices: its own settings, the real event
// bus with the real client handlers, and the real sensor adapters. Nothing listens
// on a port and nothing connects anywhere.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { PressureMatAdapter } from '#adapters/hardware/pressure-mat/index.mjs';
import { createHardwareAdapters } from '#composition/bootstrap.mjs';
import { registerClientIngress } from '#composition/modules/clientIngress.mjs';
import { createVirtualHardware } from '#composition/virtualHardware.mjs';

export const DEMO = new URL('../../../__docs/configuration/demo/', import.meta.url);
export const demoFile = (file) => parse(readFileSync(new URL(file, DEMO), 'utf8').replaceAll(/\{\{(\w+)\}\}/g, '$1'));
export const quiet = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet };
const NAMES = { popeye: 'Popeye', robin: 'Robin', olive: 'Olive', mickey: 'Mickey', winnie: 'Winnie', dorothy: 'Dorothy' };

/** A clock whose timers run in order when it is told to move. */
export function handClock(start = Date.parse('2026-12-24T15:00:00Z')) {
  let nowMs = start; let last = 0;
  const waiting = new Map();
  const add = (inMs, every, task) => { const id = last += 1; waiting.set(id, { at: nowMs + inMs, every, task }); return () => waiting.delete(id); };
  return {
    now: () => nowMs,
    get waiting() { return waiting.size; },
    after: (ms, task) => add(ms, null, task),
    every: (ms, task) => add(ms, ms, task),
    pass(ms) {
      const end = nowMs + ms;
      for (;;) {
        const [id, next] = [...waiting].filter(([, { at }]) => at <= end).sort(([, a], [, b]) => a.at - b.at)[0] ?? [];
        if (!next) break;
        nowMs = next.at;
        if (next.every) next.at += next.every; else waiting.delete(id);
        next.task();
      }
      nowMs = end;
    },
  };
}

/** What the household's settings say, from the demo's own files. `change` edits them. */
export function demoSettings(change = {}) {
  const household = (name) => demoFile(`data/household/${name}.example.yml`);
  return {
    fitness: household('fitness/config'), 'pressure-mats': household('hardware/pressure-mats/config'), 'virtual-devices': household('hardware/virtual-devices'), piano: household('piano/config'), scales: household('hardware/scales'),
    services: demoFile('data/system/config/services.example.yml'), adapters: demoFile('data/system/config/adapters.example.yml'),
    devices: household('hardware/devices'), ...change,
  };
}
export const configFor = (settings, dataDir = '/nowhere') => ({
  getHouseholdPath: (name) => path.join(dataDir, 'household', name),
  getHouseholdAppConfig: (_id, name) => settings[name] ?? null,
  resolveServiceUrl: (name) => settings.services?.[name]?.default ?? null,
  getAllAdapterConfigs: () => settings.adapters,
  getHouseholdDevices: () => settings.devices ?? {},
  getAllUserProfiles: () => new Map(Object.keys(NAMES).map((id) => [id, demoFile(`data/users/${id}/profile.example.yml`)])),
});

export function dataFolder(marker) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'virtual-'));
  mkdirSync(path.join(dataDir, 'household'));
  if (marker) writeFileSync(path.join(dataDir, 'demo-seed.marker'), `${marker}\n`);
  return { dataDir, remove: () => rmSync(dataDir, { recursive: true, force: true }) };
}

export async function virtualHouse({ marker = 'dayside-demo-seed-v1', settings = demoSettings(), busListens, logger = quiet, clock = handClock(), cards, school, screens } = {}) {
  const { dataDir, remove } = dataFolder(marker);
  const eventBus = new WebSocketEventBus({ logger: quiet });
  registerClientIngress({ eventBus, getCallLeaseService: () => null, frontendLogIngestion: { ingest() {} }, getFitnessPresence: () => null, logger: quiet });
  new PressureMatAdapter({ eventBus, config: settings['pressure-mats'], logger: quiet, now: clock.now }).start();
  const heard = [];
  for (const topic of ['fitness', 'vibration', 'rider_select', 'pressure-mat', 'midi', 'sensor', 'food-scale']) {
    eventBus.subscribe(topic, (message) => heard.push({ ...message, topic: message.topic ?? topic }));
  }
  const configService = configFor(settings, dataDir);
  const layer = createVirtualHardware({
    dataDir, configService, householdId: 'home', eventBus, busListens, nameOf: (id) => NAMES[id] ?? id, cards, school: () => school?.() ?? null, screens, scheduler: clock, now: clock.now, logger,
  });
  const adapters = layer ? createHardwareAdapters({
    mqtt: { host: '127.0.0.1', port: 1883, connect: layer.mqttConnect }, selectors: settings.fitness.selectors, logger: quiet,
    onMqttMessage: (message) => eventBus.broadcast('vibration', message),
    onSelectorSelect: (selection) => eventBus.broadcast('rider_select', { topic: 'rider_select', ...selection }),
  }) : null;
  adapters?.mqttAdapter.init(settings.fitness.equipment);
  adapters?.selectorAdapter.init();
  await new Promise((done) => setTimeout(done, 5));
  const device = (id) => layer.hardware.state().devices.find((each) => each.id === id);
  return {
    ...layer, layer, clock, eventBus, heard, settings, dataDir, device,
    of: (topic) => heard.filter((message) => message.topic === topic),
    async close() { layer?.close(); adapters?.mqttAdapter.close(); adapters?.selectorAdapter.close(); await eventBus.stop?.(); remove(); },
  };
}
