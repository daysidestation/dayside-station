import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, cleanup, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));
const ws = vi.hoisted(() => ({
  wsService: {
    subscribe: vi.fn(() => () => {}),
    onStatusChange: vi.fn((fn) => { fn({ connected: true }); return () => {}; }),
  },
}));
vi.mock('../../../../frontend/src/lib/api.mjs', () => api);
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: ws.wsService, default: ws.wsService }));

const { PhoneMixerSheet } = await import('./PhoneMixerSheet.jsx');
const { __resetRemoteMixForTests } = await import('./mixCommands.js');

const view = (extra = {}) => ({
  deviceId: 'screen-a',
  revision: 4,
  curve: { kind: 'db', rangeDb: 40 },
  step: 5,
  locks: [],
  channels: {
    master: { level: 70, muted: false },
    video: { level: 80, muted: false },
    music: { level: 60, muted: true },
    games: { level: 70, muted: false },
  },
  advertisement: { channels: ['master', 'video', 'music'], step: 5, locks: [], phoneVolume: 'master' },
  ...extra,
});

const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };
let puts;
let answer;

function serve(v) {
  api.DaysideAPI.mockImplementation((path, body, method = 'GET') => {
    if (method === 'GET') return Promise.resolve(v);
    puts.push({ path, body });
    return answer(body);
  });
}

beforeEach(() => {
  puts = [];
  answer = (body) => Promise.resolve({ ok: true, appliedAs: { channel: body.channel, level: 65, muted: false, revision: 5 } });
  api.DaysideAPI.mockReset();
});
afterEach(() => {
  cleanup();
  __resetRemoteMixForTests();
});

describe('PhoneMixerSheet', () => {
  it('draws exactly the advertised channels, Master first, with −/+ and a mute each', async () => {
    serve(view());
    render(<PhoneMixerSheet deviceId="screen-a" />);
    await flush();
    const rows = screen.getAllByTestId(/^phone-mix-row-/).map((el) => el.dataset.channel);
    expect(rows).toEqual(['master', 'video', 'music']);
    const music = screen.getByTestId('phone-mix-row-music');
    expect(within(music).getByRole('button', { name: 'Music down' })).toBeInTheDocument();
    expect(within(music).getByRole('button', { name: 'Music up' })).toBeInTheDocument();
    expect(within(music).getByRole('button', { name: 'Unmute Music' })).toBeInTheDocument();
    expect(within(music).getByText('Muted')).toBeInTheDocument();
    expect(screen.queryByTestId('phone-mix-row-speaker')).toBeNull();
  });

  it('+ on Music sends PUT …/session/mix { channel: music, step: 1 }', async () => {
    serve(view());
    render(<PhoneMixerSheet deviceId="screen-a" />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Music up' }));
    await flush();
    expect(puts).toHaveLength(1);
    expect(puts[0].path).toBe('api/v1/device/screen-a/session/mix');
    expect(puts[0].body).toMatchObject({ channel: 'music', step: 1 });
    expect(typeof puts[0].body.commandId).toBe('string');
  });

  it('a MIX_LOCKED answer shows "Locked on this screen" in the sheet\'s status line and leaves the row', async () => {
    serve(view());
    answer = () => Promise.reject(Object.assign(new Error('HTTP 502'), { status: 502, body: { code: 'MIX_LOCKED' } }));
    render(<PhoneMixerSheet deviceId="screen-a" />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Video up' }));
    await flush();
    expect(screen.getByTestId('phone-mix-status')).toHaveTextContent('Locked on this screen');
    expect(within(screen.getByTestId('phone-mix-row-video')).getByTestId('phone-mix-level')).toHaveTextContent('80');
  });

  it('a channel the screen says is locked reads "Locked" and its buttons are off', async () => {
    serve(view({ locks: ['video'], advertisement: { channels: ['master', 'video'], step: 5, locks: ['video'], phoneVolume: 'master' } }));
    render(<PhoneMixerSheet deviceId="screen-a" />);
    await flush();
    const row = screen.getByTestId('phone-mix-row-video');
    expect(within(row).getByText('Locked')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Video up' })).toBeDisabled();
  });

  it('a hardware-volume screen (phoneVolume: output) gets a Speaker row that uses the caller\'s volume path', async () => {
    serve(view({ advertisement: { channels: ['master', 'video'], step: 5, locks: [], phoneVolume: 'output' } }));
    const onStep = vi.fn();
    render(<PhoneMixerSheet deviceId="screen-a" speaker={{ level: 40, onStep }} />);
    await flush();
    const rows = screen.getAllByTestId(/^phone-mix-row-/).map((el) => el.dataset.channel);
    expect(rows).toEqual(['speaker', 'master', 'video']);
    fireEvent.click(screen.getByRole('button', { name: 'Speaker up' }));
    expect(onStep).toHaveBeenCalledWith(1);
    expect(puts).toHaveLength(0);
  });

  it('a Speaker that steps by itself steps from a level that was not read, and no number is drawn', async () => {
    serve(view({ advertisement: { channels: ['master', 'video'], step: 5, locks: [], phoneVolume: 'output' } }));
    const onStep = vi.fn();
    render(<PhoneMixerSheet deviceId="screen-a" speaker={{ level: null, relative: true, onStep }} />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Speaker down' }));
    fireEvent.click(screen.getByRole('button', { name: 'Speaker up' }));
    expect(onStep.mock.calls).toEqual([[-1], [1]]);
    expect(within(screen.getByTestId('phone-mix-row-speaker')).getByTestId('phone-mix-level').textContent).toBe('\u2014');
  });

  it('a Speaker level that was not read has no steps when each would be worked out from it', async () => {
    serve(view({ advertisement: { channels: ['master', 'video'], step: 5, locks: [], phoneVolume: 'output' } }));
    const onStep = vi.fn();
    render(<PhoneMixerSheet deviceId="screen-a" speaker={{ level: null, onStep }} />);
    await flush();
    for (const name of ['Speaker down', 'Speaker up']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name }));
    }
    expect(onStep).not.toHaveBeenCalled();
  });

  it('never a slider, on a coarse pointer or any other', async () => {
    const original = window.matchMedia;
    window.matchMedia = (q) => ({ matches: q.includes('coarse'), media: q, addEventListener() {}, removeEventListener() {} });
    try {
      serve(view());
      const { container } = render(<PhoneMixerSheet deviceId="screen-a" />);
      await flush();
      expect(container.querySelector('input[type=range]')).toBeNull();
      expect(screen.queryByRole('slider')).toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });

  it('a screen with no mix says so', async () => {
    api.DaysideAPI.mockImplementation(() => Promise.reject(Object.assign(new Error('HTTP 404'), { status: 404, body: { code: 'DEVICE_NOT_FOUND' } })));
    render(<PhoneMixerSheet deviceId="screen-a" />);
    await flush();
    expect(screen.getByTestId('phone-mix-status')).toHaveTextContent('This screen has no sound mix');
  });
});
