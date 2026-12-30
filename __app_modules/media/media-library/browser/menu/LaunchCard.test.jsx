import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';

const fkb = vi.hoisted(() => ({ available: true, launched: [] }));
vi.mock('../../../../../frontend/src/lib/kioskBridge.js', () => ({
  isKioskBridgeAvailable: () => fkb.available,
  launchIntent: (...a) => { fkb.launched.push(a); return true; },
  scheduleDismissAfterLaunch: () => {},
}));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideMediaPath: (p) => p }));

import LaunchCard from './LaunchCard.jsx';

const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: async () => body });
let anim;

beforeEach(() => {
  fkb.launched = [];
  window.__DAYSIDE_DEVICE_ID = 'livingroom-tv';
  window.HTMLElement.prototype.animate = vi.fn(() => { anim = { cancel() {}, onfinish: null }; return anim; });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.__DAYSIDE_DEVICE_ID; });

async function start(fetchImpl) {
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
  render(<LaunchCard launch={{ contentId: 'retroarch:snes/mario' }} title="Mario" onClose={() => {}} />);
  await act(async () => { anim.onfinish(); });
}

describe('LaunchCard launch gate', () => {
  it('asks for the intent for this device and shows "no game time" on PLAY_TIME_NEEDED, with no second launch path', async () => {
    await start(() => (json(403, { error: 'No game time on this screen yet', code: 'PLAY_TIME_NEEDED', details: { reasons: ['no_play_time'] } })));
    await waitFor(() => expect(screen.getByTestId('launch-need-time')).toBeTruthy());
    expect(screen.getByText(/Play on another screen/)).toBeTruthy();
    const urls = fetch.mock.calls.map(([u]) => String(u));
    expect(urls).toContain('/api/v1/launch/intent/retroarch:snes/mario?device=livingroom-tv');
    expect(urls.some((u) => u === '/api/v1/launch')).toBe(false);
    expect(fkb.launched).toHaveLength(0);
  });

  it('the ADB launch path shows the same refusal', async () => {
    fkb.available = false;
    await start(() => (json(403, { error: 'x', code: 'NOT_ELIGIBLE', details: { reasons: ['outside_play_window'] } })));
    await waitFor(() => expect(screen.getByTestId('launch-not-now')).toBeTruthy());
    fkb.available = true;
  });

  it.each([['the intent', true], ['the ADB launch', false]])('says which device it runs on when it asks for %s', async (_path, bridge) => {
    fkb.available = bridge;
    await start(() => json(200, { target: 'com.retroarch/.Main', params: {} }));
    expect(fetch.mock.calls[0][1].headers).toMatchObject({ 'X-Dayside-Device': 'fleet:livingroom-tv' });
    fkb.available = true;
  });

  it('says that games are not allowed when the play hours cannot be read, asking once', async () => {
    await start(() => json(403, { error: 'x', code: 'SCHEDULE_UNREADABLE' }));
    await waitFor(() => expect(screen.getByTestId('launch-not-now')).toBeTruthy());
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('launches the intent when allowed', async () => {
    await start(() => (json(200, { target: 'com.retroarch/.Main', params: {} })));
    await waitFor(() => expect(fkb.launched).toHaveLength(1));
  });

  it.each([['the intent', true], ['the ADB launch', false]])('shows the closed hours the server answers to %s, asking once', async (_path, bridge) => {
    fkb.available = bridge;
    await start(() => json(403, { error: 'Games are not available right now', code: 'OUTSIDE_SCHEDULE', details: { nextWindow: null } }));
    await waitFor(() => expect(screen.getByAltText('Not right now!')).toBeTruthy());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fkb.launched).toHaveLength(0);
    fkb.available = true;
  });
});
