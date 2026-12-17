import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const api = vi.hoisted(() => ({ routes: {}, calls: [] }));
vi.mock('../../../lib/api.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  DaysideAPI: vi.fn((path, body, method = 'GET') => {
    api.calls.push({ path, body, method });
    const handler = api.routes[`${method} ${path}`];
    if (handler) return handler(body);
    return Promise.reject(Object.assign(new Error('HTTP 404'), { status: 404, body: { code: 'NO_MIX' } }));
  }),
}));
const ws = vi.hoisted(() => ({ handlers: [] }));
vi.mock('../../../services/WebSocketService.js', () => {
  const wsService = {
    subscribe: (topics, fn) => { ws.handlers.push({ topics, fn }); return () => {}; },
    onStatusChange: (fn) => { fn({ connected: true }); return () => {}; },
  };
  return { wsService, default: wsService };
});

import DeviceMixSection from './DeviceMixSection.jsx';
import { __resetRemoteMixForTests } from '../../../../../__capabilities/audio-mix/browser/remote/mixCommands.js';

const view = (extra = {}) => ({
  deviceId: 'screen-a', revision: 3, step: 5, locks: ['effects'], curve: { kind: 'db', rangeDb: 40 },
  channels: {
    master: { level: 100, muted: false }, video: { level: 90, muted: false }, music: { level: 60, muted: true },
    background: { level: 25, muted: false }, effects: { level: 100, muted: false }, games: { level: 60, muted: false },
  },
  advertisement: { channels: ['master', 'video', 'music', 'background', 'effects', 'games'], step: 5, locks: ['effects'], phoneVolume: 'master' },
  ...extra,
});
const settle = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };
const mount = (id = 'screen-a') => render(<MantineProvider><DeviceMixSection deviceId={id} /></MantineProvider>);
const puts = () => api.calls.filter((c) => c.method === 'PUT').map((c) => ({ path: c.path, body: c.body }));

describe('DeviceMixSection (admin device page: Sound mix)', () => {
  beforeEach(() => { api.routes = {}; api.calls.length = 0; ws.handlers.length = 0; });
  afterEach(() => { cleanup(); __resetRemoteMixForTests(); });

  it('a device with no mix (404 NO_MIX) shows nothing', async () => {
    const { container } = mount('speaker-a');
    await settle();
    expect(container.querySelector('[data-testid="device-mix"]')).toBeNull();
  });

  it('shows every declared channel with its level, a muted one as Muted and a locked one locked', async () => {
    api.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(view());
    mount();
    await settle();
    const rows = screen.getAllByTestId(/^device-mix-row-/).map((el) => el.dataset.channel);
    expect(rows).toEqual(['master', 'video', 'music', 'background', 'effects', 'games']);
    expect(within(screen.getByTestId('device-mix-row-video')).getByTestId('device-mix-level')).toHaveTextContent('90');
    expect(within(screen.getByTestId('device-mix-row-music')).getByTestId('device-mix-level')).toHaveTextContent('Muted');
    expect(screen.getByRole('button', { name: 'Effects up' })).toBeDisabled();
    expect(within(screen.getByTestId('device-mix-row-effects')).getByText('Locked')).toBeTruthy();
  });

  it('− / + and mute are remote commands to the screen (it shows its toast); a frame on device-mix:<id> updates live', async () => {
    api.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(view());
    api.routes['PUT api/v1/device/screen-a/session/mix'] = () => Promise.resolve({ ok: true, appliedAs: { channel: 'video', level: 95, muted: false, revision: 4 } });
    mount();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Video up' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Unmute Music' }));
    await settle();
    expect(puts()).toEqual([
      { path: 'api/v1/device/screen-a/session/mix', body: expect.objectContaining({ channel: 'video', step: 1 }) },
      { path: 'api/v1/device/screen-a/session/mix', body: expect.objectContaining({ channel: 'music', toggleMute: true }) },
    ]);
    expect(ws.handlers.some((h) => h.topics.includes('device-mix:screen-a'))).toBe(true);
    const live = ws.handlers.find((h) => h.topics.includes('device-mix:screen-a'));
    await act(async () => { live.fn({ topic: 'device-mix:screen-a', mix: view({ revision: 9, channels: { ...view().channels, games: { level: 35, muted: false } } }) }); });
    await settle();
    expect(within(screen.getByTestId('device-mix-row-games')).getByTestId('device-mix-level')).toHaveTextContent('35');
  });

  it('a refused change says why in plain words', async () => {
    api.routes['GET api/v1/device/screen-a/mix'] = () => Promise.resolve(view());
    api.routes['PUT api/v1/device/screen-a/session/mix'] = () => Promise.reject(Object.assign(new Error('HTTP 409'), { status: 409, body: { code: 'DEVICE_OFFLINE' } }));
    mount();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Master down' }));
    await settle();
    expect(screen.getByTestId('device-mix-status')).toHaveTextContent('Master: Not sent — the screen is off');
  });
});
