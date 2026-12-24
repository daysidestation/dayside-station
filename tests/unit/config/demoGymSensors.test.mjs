import fs from 'node:fs';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { MQTTSensorAdapter } from '../../../__backend/src/1_adapters/hardware/mqtt-sensor/MQTTSensorAdapter.mjs';
import { BAG_TOPIC, bagSays, startSensors } from '../../../tools/config/demo-gym-sensors.mjs';

const EXAMPLE = new URL('../../../__docs/configuration/demo/data/household/fitness/config.example.yml', import.meta.url);
const { equipment } = parse(fs.readFileSync(EXAMPLE, 'utf8'));

describe('the demo gym sensors', () => {
  let dir; let sensors; let adapter;
  afterEach(() => { adapter?.close(); sensors?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const household = () => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-')); return dir; };

  it('reach the server as a real vibration sensor would', async () => {
    fs.writeFileSync(path.join(household(), 'demo-seed.marker'), 'x');
    sensors = startSensors({ dataDir: dir, port: 0, everyMs: 60 });
    await once(sensors.server, 'listening');
    const onMessage = vi.fn();
    const logger = { debug() {}, info() {}, warn() {}, error() {} };
    adapter = new MQTTSensorAdapter({ host: '127.0.0.1', port: sensors.server.address().port }, { onMessage, logger });
    expect(adapter.init(equipment)).toBe(true);
    await vi.waitFor(() => expect(onMessage).toHaveBeenCalled(), { timeout: 10_000 });
    expect(onMessage.mock.calls[0][0]).toMatchObject({ topic: 'vibration', equipmentId: 'sailor_bag', equipmentName: "The Sailor's Bag", data: { battery: 88 } });
  }, 20_000);

  it('land a few blows, settle, and rest', () => {
    const said = Array.from({ length: 50 }, (_, beat) => bagSays(beat));
    expect(said.filter((reading) => reading?.vibration)).toHaveLength(9);
    expect(said[9]).toMatchObject({ vibration: false, x_axis: 0 });
    expect(said.slice(10).every((reading) => reading === null)).toBe(true);
    expect(equipment.find(({ id }) => id === 'sailor_bag').sensor.mqtt_topic).toBe(BAG_TOPIC);
  });

  it('refuse a household that is not the demo', () => {
    expect(() => startSensors({ dataDir: household() })).toThrow('not a demo household');
  });
});
