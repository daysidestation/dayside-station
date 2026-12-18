import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createBleDeviceWatch, BLE_WATCHED_TYPES } from './BleDeviceWatch.mjs';

const T = Date.parse('2026-12-18T06:05:00Z');
const equipment = [{ id: 'ball', type: 'punching_ball', ble: '00:11:22:00:00:01' }, { id: 'rope', type: 'jumprope', ble: '00:11:22:00:00:02' }, { id: 'bike', cadence: 7 }];
const frame = (devices, extra = {}) => ({ type: 'ble_device_status', configSource: 'local-file', configPending: true, devices, ...extra });
const both = (ball, rope = 'scanning') => frame([{ equipmentId: 'ball', state: ball }, { equipmentId: 'rope', state: rope }]);

describe('BleDeviceWatch', () => {
  it('the 2026-12-18 outage: the ball missing from the bridge\'s list for a minute is one warning, and it clears once', () => {
    const w = createBleDeviceWatch({ getEquipment: () => equipment });
    w.observe(frame([{ equipmentId: 'rope', state: 'scanning' }]), T);
    expect(w.check(T + 59_000)).toEqual([]);
    const out = w.check(T + 60_000);
    expect(out).toEqual([{ level: 'warn', event: 'fitness.ble.device_unwatched', data: { equipmentId: 'ball', state: 'missing', forMs: 60_000, configSource: 'local-file', configPending: true } }]);
    // The bridge keeps reporting (every 5 s in life); one more frame keeps it from counting as silent.
    w.observe(frame([{ equipmentId: 'rope', state: 'scanning' }]), T + 115_000);
    expect(w.check(T + 120_000)).toEqual([]);
    w.observe(frame([{ equipmentId: 'ball', state: 'scanning' }, { equipmentId: 'rope', state: 'scanning' }], { configSource: 'app-config', configPending: false }), T + 130_000);
    expect(w.check(T + 130_000)).toEqual([{ level: 'info', event: 'fitness.ble.device_watched_again', data: { equipmentId: 'ball', afterMs: 130_000 } }]);
  });

  it('a bridge that stops reporting for 90 s is one warning; equipment without a BLE address is never expected', () => {
    const w = createBleDeviceWatch({ getEquipment: () => equipment });
    expect(w.check(T + 500_000)).toEqual([]); // nothing seen since boot: no claim
    w.observe(frame([{ equipmentId: 'ball', state: 'connected' }, { equipmentId: 'rope', state: 'scanning' }]), T);
    expect(w.check(T + 90_000)).toEqual([{ level: 'warn', event: 'fitness.ble.bridge_silent', data: { silentMs: 90_000 } }]);
    expect(w.check(T + 95_000)).toEqual([]);
  });

  it('the silence warning clears with bridge_back when a frame arrives again', () => {
    const w = createBleDeviceWatch({ getEquipment: () => equipment });
    w.observe(both('connected'), T);
    expect(w.check(T + 90_000)).toHaveLength(1);
    w.observe(both('connected'), T + 200_000);
    expect(w.check(T + 200_000)).toEqual([{ level: 'info', event: 'fitness.ble.bridge_back', data: { silentMs: 200_000 } }]);
    expect(w.check(T + 210_000)).toEqual([]);
  });

  it('raises no device warnings while the bridge is silent, and the device clock restarts when it comes back', () => {
    const w = createBleDeviceWatch({ getEquipment: () => equipment });
    w.observe(both('stuck'), T);
    // Ball has been stuck in the last frame for 90 s, but the bridge itself went quiet: only the bridge warning.
    expect(w.check(T + 90_000)).toEqual([{ level: 'warn', event: 'fitness.ble.bridge_silent', data: { silentMs: 90_000 } }]);
    expect(w.check(T + 300_000)).toEqual([]);
    // Bridge back, still reporting the ball stuck: no device warning until it has been bad for 60 s of fresh reports.
    w.observe(both('stuck'), T + 310_000);
    expect(w.check(T + 310_000).map((e) => e.event)).toEqual(['fitness.ble.bridge_back']);
    w.observe(both('stuck'), T + 365_000);
    expect(w.check(T + 365_000)).toEqual([]);
    w.observe(both('stuck'), T + 370_000);
    expect(w.check(T + 370_000)).toEqual([{ level: 'warn', event: 'fitness.ble.device_unwatched', data: { equipmentId: 'ball', state: 'stuck', forMs: 60_000, configSource: 'local-file', configPending: true } }]);
  });

  it('a device that recovers and then fails again warns again', () => {
    const w = createBleDeviceWatch({ getEquipment: () => equipment });
    w.observe(both('not-watched'), T);
    w.observe(both('not-watched'), T + 60_000);
    expect(w.check(T + 60_000).map((e) => e.event)).toEqual(['fitness.ble.device_unwatched']);
    w.observe(both('connected'), T + 65_000);
    expect(w.check(T + 65_000)).toEqual([{ level: 'info', event: 'fitness.ble.device_watched_again', data: { equipmentId: 'ball', afterMs: 65_000 } }]);
    w.observe(both('restarting'), T + 70_000);
    w.observe(both('restarting'), T + 125_000);
    expect(w.check(T + 125_000)).toEqual([]);
    w.observe(both('restarting'), T + 130_000);
    expect(w.check(T + 130_000)).toEqual([{ level: 'warn', event: 'fitness.ble.device_unwatched', data: { equipmentId: 'ball', state: 'restarting', forMs: 60_000, configSource: 'local-file', configPending: true } }]);
  });

  it('a short blip under a minute never warns', () => {
    const w = createBleDeviceWatch({ getEquipment: () => equipment });
    w.observe(both('restarting'), T);
    w.observe(both('scanning'), T + 30_000);
    w.observe(both('scanning'), T + 70_000);
    expect(w.check(T + 70_000)).toEqual([]);
  });

  it('times come from the server, never the frame\'s own clock', () => {
    const w = createBleDeviceWatch({ getEquipment: () => equipment });
    // Bridge clock is a day behind; the frame still counts as just received.
    w.observe({ ...both('connected'), at: '2026-12-17T06:05:00Z' }, T);
    expect(w.check(T + 10_000)).toEqual([]);
  });

  it('ignores other frame types, and a config read that throws leaves the bridge watch working', () => {
    let boom = false;
    const w = createBleDeviceWatch({ getEquipment: () => { if (boom) throw new Error('config gone'); return equipment; } });
    w.observe({ type: 'heart_rate', devices: [] }, T);
    expect(w.check(T + 500_000)).toEqual([]);
    w.observe(both('connected'), T);
    boom = true;
    expect(w.check(T + 90_000)).toEqual([{ level: 'warn', event: 'fitness.ble.bridge_silent', data: { silentMs: 90_000 } }]);
  });

  it('a device removed from the config stops being expected, and its open warning is closed', () => {
    let list = equipment;
    const w = createBleDeviceWatch({ getEquipment: () => list });
    w.observe(frame([{ equipmentId: 'rope', state: 'scanning' }]), T);
    expect(w.check(T + 60_000)).toHaveLength(1);
    list = equipment.filter((e) => e.id !== 'ball');
    w.observe(frame([{ equipmentId: 'rope', state: 'scanning' }]), T + 65_000);
    expect(w.check(T + 65_000)).toEqual([{ level: 'info', event: 'fitness.ble.device_watched_again', data: { equipmentId: 'ball', afterMs: 65_000, reason: 'removed-from-config' } }]);
    expect(w.check(T + 100_000)).toEqual([]);
  });

  it('a device dropped from config after its warning is closed once and not warned again before the next frame', () => {
    let list = equipment;
    const w = createBleDeviceWatch({ getEquipment: () => list });
    w.observe(frame([{ equipmentId: 'rope', state: 'scanning' }]), T);
    expect(w.check(T + 60_000).map((e) => e.event)).toEqual(['fitness.ble.device_unwatched']);
    list = equipment.filter((e) => e.id !== 'ball');
    expect(w.check(T + 62_000)).toEqual([{ level: 'info', event: 'fitness.ble.device_watched_again', data: { equipmentId: 'ball', afterMs: 62_000, reason: 'removed-from-config' } }]);
    expect(w.check(T + 64_000)).toEqual([]);
  });

  it('only expects equipment whose type the bridge has a decoder for', () => {
    const w = createBleDeviceWatch({ getEquipment: () => [...equipment, { id: 'mystery', type: 'smart_kettle', ble: '00:11:22:00:00:09' }] });
    w.observe(both('connected'), T);
    w.observe(both('connected'), T + 80_000);
    expect(w.check(T + 80_000)).toEqual([]);
  });

  it('the watched types match the bridge decoder list', () => {
    const src = readFileSync(new URL('../../satellites/fitness-controller/src/ble.mjs', import.meta.url), 'utf8');
    const block = src.match(/const DECODER_MAP = \{([^}]*)\}/)[1];
    const keys = [...block.matchAll(/'([^']+)'\s*:/g)].map((m) => m[1]);
    expect([...BLE_WATCHED_TYPES].sort()).toEqual(keys.sort());
  });

  describe('a monitor that keeps restarting', () => {
    const withRestarts = (ball, restarts) => frame([{ equipmentId: 'ball', state: ball, restarts }, { equipmentId: 'rope', state: 'scanning', restarts: 0 }]);

    it('warns once when the restart count rises by 3 within 5 minutes, even though each restart recovers', () => {
      const w = createBleDeviceWatch({ getEquipment: () => equipment });
      w.observe(withRestarts('scanning', 0), T);
      w.observe(withRestarts('restarting', 1), T + 30_000);
      w.observe(withRestarts('scanning', 1), T + 35_000);
      w.observe(withRestarts('restarting', 2), T + 70_000);
      w.observe(withRestarts('scanning', 2), T + 75_000);
      expect(w.check(T + 75_000)).toEqual([]);
      w.observe(withRestarts('restarting', 3), T + 110_000);
      w.observe(withRestarts('scanning', 3), T + 115_000);
      expect(w.check(T + 115_000)).toEqual([{ level: 'warn', event: 'fitness.ble.device_restarting', data: { equipmentId: 'ball', restarts: 3, addedRestarts: 3, windowMs: 115_000 } }]);
      w.observe(withRestarts('restarting', 4), T + 150_000);
      expect(w.check(T + 150_000)).toEqual([]);
    });

    it('clears with device_steady after 5 minutes with no new restarts', () => {
      const w = createBleDeviceWatch({ getEquipment: () => equipment });
      w.observe(withRestarts('scanning', 0), T);
      for (let i = 1; i <= 3; i++) w.observe(withRestarts('scanning', i), T + i * 20_000);
      expect(w.check(T + 60_000).map((e) => e.event)).toEqual(['fitness.ble.device_restarting']);
      for (let t = 65_000; t < 360_000; t += 5_000) w.observe(withRestarts('connected', 3), T + t);
      expect(w.check(T + 355_000)).toEqual([]);
      w.observe(withRestarts('connected', 3), T + 360_000);
      expect(w.check(T + 360_000)).toEqual([{ level: 'info', event: 'fitness.ble.device_steady', data: { equipmentId: 'ball', restarts: 3, steadyMs: 300_000 } }]);
      expect(w.check(T + 365_000)).toEqual([]);
    });

    it('restarts spread over more than 5 minutes never warn', () => {
      const w = createBleDeviceWatch({ getEquipment: () => equipment });
      w.observe(withRestarts('scanning', 0), T);
      for (let i = 1; i <= 6; i++) {
        w.observe(withRestarts('scanning', i), T + i * 160_000);
        expect(w.check(T + i * 160_000)).toEqual([]);
      }
    });

    it('a counter that drops (the bridge rebooted) is a fresh baseline, never a warning', () => {
      const w = createBleDeviceWatch({ getEquipment: () => equipment });
      w.observe(withRestarts('scanning', 9), T); // first sight: a high count is history, not news
      expect(w.check(T)).toEqual([]);
      w.observe(withRestarts('scanning', 0), T + 10_000);
      w.observe(withRestarts('scanning', 2), T + 20_000);
      expect(w.check(T + 20_000)).toEqual([]);
      w.observe(withRestarts('scanning', 3), T + 30_000);
      expect(w.check(T + 30_000)).toEqual([{ level: 'warn', event: 'fitness.ble.device_restarting', data: { equipmentId: 'ball', restarts: 3, addedRestarts: 3, windowMs: 20_000 } }]);
    });
  });
});
