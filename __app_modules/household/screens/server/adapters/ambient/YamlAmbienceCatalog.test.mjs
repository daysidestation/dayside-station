import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { YamlAmbienceCatalog } from './YamlAmbienceCatalog.mjs';

const roots = [];
async function household(yaml) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-'));
  roots.push(dir);
  if (yaml !== null) {
    await fs.mkdir(path.join(dir, 'ambience'));
    await fs.writeFile(path.join(dir, 'ambience', 'living-room.yml'), yaml);
  }
  return dir;
}
afterEach(async () => { await Promise.all(roots.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))); });

const valid = `selector:
  version: 1
  device: livingroom-tv
  timeZone: America/Los_Angeles
  controller:
    mqtt_topic: zigbee2mqtt-usb/Living Room Playback Controller/action
    arm_ms: 600000
    settle_ms: 500
    actions:
      single: start
      double: clear
  schedule:
    vacation_entity: binary_sensor.vacation_mode
  programs:
    christmas-sacred: {art: art:sacred}
    christmas-secular: {art: art:secular}
    christmas-mixed: {art: art:mixed}
    july-4th: {art: art:july}
    sunday: {art: art:sunday}
    general: {art: art:general}
`;

describe('YamlAmbienceCatalog', () => {
  it('loads the fixed household file and preserves valid controller actions', async () => {
    const catalog = new YamlAmbienceCatalog({ householdDir: await household(valid.replace('device: livingroom-tv', 'device: studio-display')), logger: { warn() {} } });
    const value = await catalog.load();
    expect(value.device).toBe('studio-display');
    expect(value.programs.general.art).toBe('art:general');
    expect(value.controller.actions).toEqual({ single: 'start', double: 'clear' });
  });
  it('returns null for an absent catalog and unsafe references', async () => {
    const logger = { warn() {} };
    expect(await new YamlAmbienceCatalog({ householdDir: await household(null), logger }).load()).toBeNull();
    expect(await new YamlAmbienceCatalog({ householdDir: await household(valid.replace('art:sacred', 'art:../x')), logger }).load()).toBeNull();
  });
  it('disables only an invalid controller block', async () => {
    const text = valid.replace('single: start', 'single: {inline: action}');
    const value = await new YamlAmbienceCatalog({ householdDir: await household(text), logger: { warn() {} } }).load();
    expect(value.programs.general.art).toBe('art:general');
    expect(value.controller).toBeUndefined();
  });
  it('warns once per invalid revision and resets after a valid revision', async () => {
    const dir = await household(valid.replace('single: start', 'single: {inline: action}'));
    const warnings = [];
    const catalog = new YamlAmbienceCatalog({ householdDir: dir, logger: { warn: (...args) => warnings.push(args) } });
    expect((await catalog.load()).controller).toBeUndefined();
    expect((await catalog.load()).controller).toBeUndefined();
    expect(warnings).toHaveLength(1);
    await fs.writeFile(path.join(dir, 'ambience', 'living-room.yml'), valid);
    expect((await catalog.load()).controller.actions).toEqual({ single: 'start', double: 'clear' });
    await fs.writeFile(path.join(dir, 'ambience', 'living-room.yml'), valid.replace('single: start', 'single: {inline: action}'));
    await catalog.load();
    expect(warnings).toHaveLength(2);
  });
});

it('preserves valid themes and isolates malformed entries', async () => {
  const text = valid + `  label: Living Room
  themes:
    christmas: {label: Christmas, art: 'art:sacred'}
    wrong: {label: Invalid, art: '../x'}
`;
  const value = await new YamlAmbienceCatalog({householdDir:await household(text),logger:{warn(){}}}).load();
  expect(value.label).toBe('Living Room');
  expect(value.themes).toEqual({christmas:{label:'Christmas',art:'art:sacred'}});
  expect(value.controller.actions.single).toBe('start');
});
