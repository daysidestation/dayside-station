import { expect, it, vi } from 'vitest';
import { createDeviceApiRouter } from '#composition/modules/deviceApi.mjs';

const room = 'livingroom-tv';
const devices = {
  [room]: { type: 'shield-tv', name: 'Living Room TV', device_control: {},
    content_control: { provider: 'dayside-android', meetings: { zoom: true }, host: '192.168.7.6', auth_ref: 'control' } },
  den: { type: 'shield-tv', name: 'Den', device_control: {},
    content_control: { provider: 'dayside-android', host: '192.168.7.7', auth_ref: 'control' } },
};
const configService = {
  getDefaultHouseholdId: () => 'home', getHouseholdAuth: () => ({ [room]: { token: 'synthetic' }, den: { token: 'synthetic' } }),
  getDeviceConfig: id => devices[id], getHouseholdDevices: () => ({ devices }),
};

function meetings() {
  const seen = [];
  createDeviceApiRouter({ configService, householdId: 'home', shareTargets: [{ id: room }, { id: 'den' }],
    deviceServices: {}, fleetService: {}, sessionControlService: { getSnapshot: () => null }, callControl: { hasActive: () => false },
    httpClient: { get: vi.fn(), post: vi.fn(), delete: vi.fn() }, onMeetings: m => seen.push(m) });
  return seen[0];
}

it('exposes what a parent-approved ask may name: only screens that open meetings, only direct meeting links', () => {
  const m = meetings();
  expect(m.screens()).toEqual([{ id: room, label: 'Living Room TV' }]);
  expect(m.label(room)).toBe('Living Room TV');
  const link = 'https://us02web.zoom.us/j/81234567890?pwd=abc';
  expect(m.accepts({ deviceId: room, url: link })).toBe(true);
  expect(m.accepts({ deviceId: 'den', url: link })).toBe(false);          // meetings.zoom is not true
  expect(m.accepts({ deviceId: 'unknown', url: link })).toBe(false);
  for (const url of ['https://evil.example/j/81234567890', 'https://zoom.us.evil.example/j/81234567890',
    'https://zoom.us/my/room', 'zoommtg://zoom.us/join?confno=1', 'https://zoom.us/j/81234567890#x', null]) {
    expect(m.accepts({ deviceId: room, url })).toBe(false);
  }
});
