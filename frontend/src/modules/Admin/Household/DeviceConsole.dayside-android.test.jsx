import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  status: vi.fn(),
  settings: vi.fn(),
  action: vi.fn(),
  updateSetting: vi.fn(),
  screenshot: vi.fn(),
  // No session player: the Session panel stays out of the console.
  session: vi.fn(async () => { throw Object.assign(new Error('unsupported'), { code: 'DAYSIDE_ANDROID_UNSUPPORTED' }); }),
  playback: vi.fn(async () => null),
}));

vi.mock('./deviceConsoleApi.js', () => ({ default: api }));
vi.mock('../shared/feedback.js', () => ({ notifySuccess: vi.fn(), notifyFailure: vi.fn() }));

import DeviceConsole from './DeviceConsole.jsx';

const NativeURL = URL;
const daysideStatus = {
  ok: true,
  provider: 'dayside-android',
  device: { id: 'tablet', name: 'Piano tablet', address: 'kiosk.test:8780' },
  summary: { model: 'SM-T590', appVersion: '2.1.0', screenOn: true, kioskLocked: true, foregroundPackage: 'net.example.kiosk', screensaver: null },
  details: { ready: true },
  companionApps: [],
  capabilities: { actions: ['screen-on', 'screen-off', 'restart-app', 'reboot', 'refresh'] },
};
const daysideSettings = {
  ok: true,
  settings: [
    { key: 'debug.execEnabled', value: false, type: 'boolean', editable: true, sensitive: false },
    { key: 'webview.loadTimeoutSec', value: 20, type: 'number', editable: true, sensitive: false },
    { key: 'webview.userAgentSuffix', value: 'https://station.test/piano', type: 'string', editable: true, sensitive: false },
  ],
};

function renderConsole() {
  return render(
    <MantineProvider>
      <MemoryRouter initialEntries={['/admin/household/devices/tablet/console']}>
        <Routes>
          <Route path="/admin/household/devices/:deviceId/console" element={<DeviceConsole />} />
        </Routes>
      </MemoryRouter>
    </MantineProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.status.mockResolvedValue(daysideStatus);
  api.settings.mockResolvedValue(daysideSettings);
  api.screenshot.mockResolvedValue({ blob: new Blob(['png'], { type: 'image/png' }), capturedAt: '2026-11-16T12:00:00.000Z' });
  api.action.mockResolvedValue({ ok: true });
  api.updateSetting.mockResolvedValue({ ok: true });
  vi.stubGlobal('URL', class extends NativeURL {
    static createObjectURL = vi.fn(() => 'blob:test-shot');
    static revokeObjectURL = vi.fn();
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('kiosk console for a device on the Android kiosk app', () => {
  it('uses neutral wording and never says Fully Kiosk', async () => {
    renderConsole();
    expect(await screen.findByText('Kiosk · kiosk.test:8780')).toBeTruthy();
    expect(screen.getByText(/^Kiosk settings \(/)).toBeTruthy();
    expect(screen.getByText(/Reboot is sent through the Dayside Station app/)).toBeTruthy();
    expect(screen.queryByText(/Fully/)).toBeNull();
  });

  it('hides the screensaver controls and the screensaver state', async () => {
    renderConsole();
    await screen.findByText('Kiosk · kiosk.test:8780');
    expect(screen.queryByRole('button', { name: 'Screensaver' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start screensaver' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop screensaver' })).toBeNull();
    expect(screen.queryByText(/Screensaver (in)?active/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Screen on' })).toBeTruthy();
  });

  it('asks before restarting, without naming Fully', async () => {
    renderConsole();
    await screen.findByText('Kiosk · kiosk.test:8780');
    fireEvent.click(screen.getByRole('button', { name: 'Restart app' }));
    expect(await screen.findByText('Restart the kiosk app?')).toBeTruthy();
    expect(screen.queryByText(/Fully/)).toBeNull();
  });

  it('edits the settings the device lists, with no number ceiling', async () => {
    renderConsole();
    await screen.findByText('Kiosk · kiosk.test:8780');
    fireEvent.click(screen.getByText(/^Kiosk settings \(/));
    await screen.findByPlaceholderText('Search settings');

    const stringRow = screen.getByText('webview.userAgentSuffix').closest('tr');
    fireEvent.change(within(stringRow).getByRole('textbox'), { target: { value: 'https://station.test/home' } });
    fireEvent.click(within(stringRow).getByRole('button', { name: 'Save webview.userAgentSuffix' }));
    await waitFor(() => expect(api.updateSetting).toHaveBeenCalledWith('tablet', 'webview.userAgentSuffix', 'https://station.test/home'));

    const numberRow = screen.getByText('webview.loadTimeoutSec').closest('tr');
    fireEvent.change(within(numberRow).getByRole('textbox'), { target: { value: '100000' } });
    fireEvent.blur(within(numberRow).getByRole('textbox'));
    fireEvent.click(within(numberRow).getByRole('button', { name: 'Save webview.loadTimeoutSec' }));
    await waitFor(() => expect(api.updateSetting).toHaveBeenCalledWith('tablet', 'webview.loadTimeoutSec', 100000));
  });
});

describe('console for a native-home tablet', () => {
  const tabletStatus = {
    ...daysideStatus,
    summary: {
      model: 'SM-T590', androidVersion: '10', appVersion: '0.2-tablet.47', screenOn: true,
      kioskLocked: null, lockState: 'Open for Dad', lockDetail: 'lock not confirmed',
      foregroundPackage: 'Dayside Station · Phone screens', orientation: 'landscape', resolution: '1920x1200',
      ipAddress: '10.0.0.170', wifiSignal: 4, ssid: null,
    },
    capabilities: { actions: ['screen-on', 'screen-off', 'set-brightness', 'restart-app', 'set-volume', 'speak', 'reboot', 'owner-release', 'owner-resume', 'home-lock'] },
  };

  beforeEach(() => { api.status.mockResolvedValue(tabletStatus); });

  it('shows the home lock, not the web kiosk lock, and fills the tiles the device reports', async () => {
    renderConsole();
    expect(await screen.findByText('Open for Dad')).toBeTruthy();
    expect(screen.getByText('lock not confirmed')).toBeTruthy();
    expect(screen.queryByText('Unlocked')).toBeNull();
    expect(screen.getByText('Dayside Station · Phone screens')).toBeTruthy();
    expect(screen.getByText(/orientation landscape/)).toBeTruthy();
    expect(screen.getByText(/Android 10/)).toBeTruthy();
    expect(screen.getByText('Connected')).toBeTruthy();
  });

  it('leaves out the web kiosk controls, which do not apply to a native home', async () => {
    renderConsole();
    await screen.findByText('Open for Dad');
    for (const name of ['Lock kiosk', 'Unlock kiosk', 'Maintenance on', 'Maintenance off', 'Foreground', 'Start URL', 'Refresh page', 'Reset WebView', 'Load', 'Launch']) {
      expect(screen.queryByRole('button', { name }), name).toBeNull();
    }
    expect(screen.queryByText('Current page')).toBeNull();
    expect(screen.queryByLabelText('Overlay message')).toBeNull();
    expect(screen.getByRole('button', { name: 'Screen on' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reboot device' })).toBeTruthy();
  });

  it('Lock now locks the tablet through the native home, once, with no unlock beside it', async () => {
    renderConsole();
    await screen.findByText('Open for Dad');
    const lockButtons = screen.getAllByRole('button', { name: 'Lock now' });
    expect(lockButtons).toHaveLength(1);
    fireEvent.click(lockButtons[0]);
    await waitFor(() => expect(api.action).toHaveBeenCalledWith('tablet', 'home-lock', {}));
    expect(screen.queryByRole('button', { name: /Unlock/ })).toBeNull();
  });

  it('shows what the lock watch found in place of the kiosk\'s own word, with the way to fix it', async () => {
    const lock = { state: 'not-locked', text: 'Its app restarted 5 times in a row and released the lock.', fix: 'resume',
      since: '2026-12-24T11:00:00.000Z', checkedAt: '2026-12-24T12:00:00.000Z' };
    api.status.mockResolvedValue({ ...daysideStatus, lock, capabilities: { actions: ['owner-resume'] } });
    renderConsole();
    expect(await screen.findByText('Not fully locked')).toBeInTheDocument();
    expect(screen.getByText(lock.text)).toBeInTheDocument();
    expect(screen.queryByText('Locked')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on full lock' }));
    expect(await screen.findByText('Turn the full lock back on?')).toBeInTheDocument();
    expect(api.action).not.toHaveBeenCalled();
  });

  it('keeps the kiosk\'s own word on a device nobody watches, and says so', async () => {
    api.status.mockResolvedValue({ ...daysideStatus, lock: { state: 'not-watched', text: null, fix: null, since: null, checkedAt: null } });
    renderConsole();
    expect(await screen.findByText('Locked')).toBeInTheDocument();
    expect(screen.getByText(/not watched/)).toBeInTheDocument();
  });
});
