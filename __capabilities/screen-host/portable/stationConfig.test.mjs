// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { resolveStationConfig } from './stationConfig.mjs';
import { act, renderHook } from '@testing-library/react';
import { DaysideAPI } from '../../../frontend/src/lib/api.mjs';
import { useDeviceConfig } from '../../../frontend/src/lib/hooks/useDeviceConfig.js';
import { useStationConfig } from '../browser/station/useStationConfig.js';

vi.mock('../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../frontend/src/lib/ui/createAppLogger.js', () => ({
  createAppLogger: () => ({ debug() {}, warn() {} }),
}));

it('preserves explicit overrides and fleet limits', () => {
  const result = resolveStationConfig({
    fleet: { audio: { ceiling: 0.6 }, diagnostics: true },
    kind: { audio: { level: 0.5 } },
    device: { audio: { level: 0 } },
    instance: { diagnostics: false, audio: { ceiling: 1 } },
    legacy: {},
  });
  expect(result.values.audio).toEqual({ level: 0, ceiling: 0.6 });
  expect(result.values.diagnostics).toBe(false);
  expect(result.sources['audio.level']).toBe('device');
  expect(result.sources['audio.ceiling']).toBe('fleet');
});

it('defaults to local interaction without diagnostics or hardware', () => {
  expect(resolveStationConfig()).toEqual({
    values: { diagnostics: false }, sources: { diagnostics: 'builtin' }, issues: [],
  });
});

it('replaces arrays and merges leaves without loosening limits', () => {
  const { values, sources } = resolveStationConfig({
    fleet: { controls: { mute: false }, input: { types: ['keyboard', 'touch'] } },
    kind: { audio: { ceiling: 0.8 }, resolution: { width: 800, height: 600 } },
    legacy: { resolution: { width: 900 } },
    device: { audio: { ceiling: 0 }, controls: { volume: false } },
    instance: { controls: { mute: true, volume: true }, input: { types: [] }, audio: { ceiling: 0.9 } },
  });
  expect(values).toMatchObject({
    controls: { mute: false, volume: false }, audio: { ceiling: 0 },
    resolution: { width: 900, height: 600 }, input: { types: [] },
  });
  expect(sources).toMatchObject({ 'controls.mute': 'fleet', 'resolution.width': 'legacy', 'resolution.height': 'kind' });
});

it('reports invalid paths and preserves valid lower layers', () => {
  const { values, issues } = resolveStationConfig({
    fleet: { audio: { level: 0.2 } },
    instance: { audio: { level: NaN, ceiling: 2 }, input: [], resolution: { width: -2 }, diagnostics: 'false', grants: true },
  });
  expect(values).toEqual({ diagnostics: false, audio: { level: 0.2 } });
  expect(issues.map(issue => issue.path)).toEqual(['audio.level', 'audio.ceiling', 'input', 'resolution.width', 'diagnostics', 'grants']);
});

it('keeps existing device results and projects only allowed settings', async () => {
  const devices = { a: { bindings: ['raw'], station: { room: 'a', audio: { mute: false } } } };
  DaysideAPI.mockResolvedValueOnce({ devices, stationDefaults: { deviceId: 'b', input: { keyboard_id: 'key' } } });
  const hook = renderHook(() => useDeviceConfig({}, 'screen', 'a'));
  await act(async () => {});
  expect(hook.result.current.devices).toBe(devices);
  expect(hook.result.current.stationSettings).toEqual({
    fleet: {}, device: { audio: { mute: false } },
    issues: [{ layer: 'fleet', path: 'deviceId' }, { layer: 'fleet', path: 'input.keyboard_id' }, { layer: 'device', path: 'room' }],
  });
  hook.unmount();
});

it('uses legacy touch and resolution, discards late loads and hides retained data between rooms', async () => {
  const requests = [];
  DaysideAPI.mockImplementation(() => new Promise(resolve => requests.push(resolve)));
  const layout = { input: { type: 'touch' }, resolution: { width: 720, height: 480 }, station: { audio: { mute: false } } };
  const hook = renderHook(id => useStationConfig('screen', id, layout), { initialProps: 'a' });
  const local = { diagnostics: false, input: layout.input, resolution: layout.resolution, audio: { mute: false } };
  expect(hook.result.current.values).toEqual(local);
  hook.rerender('b');
  await act(async () => requests[1]({
    stationDefaults: { diagnostics: true }, stationTypes: { screen: { input: { type: 'remote' }, audio: { ceiling: 0.7 } } },
    devices: { a: { station: { audio: { level: 0.1 } } }, b: { station: { audio: { level: 0.3, mute: true } } } },
  }));
  await act(async () => requests[0]({ stationDefaults: { diagnostics: false } }));
  expect(hook.result.current.values).toEqual({ ...local, diagnostics: true, audio: { ceiling: 0.7, level: 0.3, mute: false } });
  expect(hook.result.current.sources).toMatchObject({ 'input.type': 'legacy', 'audio.mute': 'instance', 'audio.level': 'device' });
  hook.rerender('a');
  expect(hook.result.current.values).toEqual(local);
  await act(async () => requests[2]({ a: { station: { audio: { level: 0.1 } } } }));
  expect(hook.result.current.values.audio.level).toBe(0.1);
  hook.unmount();
});

it('accepts only select for opt-in background taps', () => {
  const { values, issues } = resolveStationConfig({
    fleet: { input: { gestures: { tap: 'select' } } },
    instance: { input: { gestures: { tap: 'display:sleep' } } },
  });
  expect(values.input.gestures.tap).toBe('select');
  expect(issues).toEqual([{ layer: 'instance', path: 'input.gestures.tap' }]);
});

it('treats type and types as alternative declarations at each layer', () => {
  const fleet = { input: { type: 'keyboard', gestures: { tap: 'select' } } };
  const device = { input: { types: ['mouse', 'pointer', 'gamepad', 'remote'] } };
  const many = resolveStationConfig({ fleet, device });
  expect(many.values.input).toEqual({ ...device.input, gestures: fleet.input.gestures });
  expect(many.sources['input.type']).toBeUndefined();
  const one = resolveStationConfig({ fleet, device, instance: { input: { type: 'touch' } } });
  expect(one.values.input).toEqual({ type: 'touch', gestures: fleet.input.gestures });
  expect(one.sources['input.types']).toBeUndefined();
});
