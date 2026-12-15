import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));
vi.mock('../../lib/api.mjs', () => api);

const ws = vi.hoisted(() => ({ listeners: new Map(), unsubscribe: vi.fn() }));
vi.mock('../../services/WebSocketService.js', () => ({
  wsService: {
    subscribeTopic: (topic, callback) => { ws.listeners.set(topic, callback); return ws.unsubscribe; },
  },
}));

const camera = vi.hoisted(() => ({ args: null, state: 'live' }));
vi.mock('../../lib/camera/useBarcodeScanner.js', () => ({
  useBarcodeScanner: (args) => { camera.args = args; return { cameraState: camera.state, stop: () => {} }; },
}));

vi.mock('../../lib/ui/createAppLogger.js', () => {
  const quiet = { info() {}, warn() {}, debug() {}, error() {} };
  return { createAppLogger: () => ({ ...quiet, child: () => quiet }) };
});

import PhoneScanPage, { PHONE_SCAN_FORMATS, ROUTE_STORAGE_KEY, OUTCOME_WAIT_MS, scanLine } from './PhoneScanPage.jsx';

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/home', '/scan']} initialIndex={1}>
      <Routes>
        <Route path="/scan" element={<PhoneScanPage />} />
        <Route path="/home" element={<p>home page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const outcome = (frame) => act(() => ws.listeners.get('barcode-relay')?.({ topic: 'barcode-relay', type: 'scan-outcome', ...frame }));
const decode = (code) => act(async () => { camera.args.onDecode(code); });

let ids;
beforeEach(() => {
  ids = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `scan-${++ids}`);
  window.localStorage.clear();
  ws.listeners.clear();
  camera.args = null;
  camera.state = 'live';
  api.DaysideAPI.mockReset();
  api.DaysideAPI.mockImplementation(async (path, data, method) => (
    method === 'POST' ? { ok: true, eventId: data.scanId, device: 'phone-scanner' } : { ok: true, device: 'phone-scanner', routes: ['content', 'nutribot'] }
  ));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('PhoneScanPage', () => {
  it('reads every household code format, continuously, once the scanner is known', async () => {
    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    expect(camera.args.continuous).toBe(true);
    expect(camera.args.formats).toEqual(PHONE_SCAN_FORMATS);
    expect(PHONE_SCAN_FORMATS).toEqual(expect.arrayContaining(['qr_code', 'code_128', 'code_39', 'data_matrix', 'ean_13', 'ean_8', 'upc_a', 'upc_e']));
  });

  it('posts each decode with its own scanId and the chosen route, then shows the outcome', async () => {
    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    await decode('go:living-room:plex:594036');
    expect(api.DaysideAPI).toHaveBeenCalledWith('api/v1/scan/phone', { code: 'go:living-room:plex:594036', scanId: 'scan-1', route: 'content' }, 'POST');
    outcome({ eventId: 'scan-1', device: 'phone-scanner', namespace: 'content', status: 'dispatched', ok: true, message: '' });
    expect(await screen.findByText('Sent to the screen')).toBeTruthy();
    // Another page's scan is not ours.
    outcome({ eventId: 'someone-else', namespace: 'product', status: 'logged', ok: true });
    expect(screen.queryByText('Food logged')).toBeNull();
  });

  it('shows the outcome even when it arrives before the POST answers', async () => {
    let answer;
    api.DaysideAPI.mockImplementation((path, data, method) => (method === 'POST'
      ? new Promise((resolve) => { answer = resolve; })
      : Promise.resolve({ ok: true, device: 'phone-scanner', routes: ['content'] })));
    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    await decode('cmd:volume:30');
    outcome({ eventId: 'scan-1', namespace: 'command', status: 'dispatched', ok: true });
    await act(async () => answer({ ok: true }));
    expect(screen.getByText('Command sent')).toBeTruthy();
  });

  it('says "Sent" when no outcome arrives within three seconds', async () => {
    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    vi.useFakeTimers();
    await decode('012345678905');
    expect(screen.getByText('Sending…')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(OUTCOME_WAIT_MS); });
    expect(screen.getByText('Sent')).toBeTruthy();
  });

  it('shows a refusal with its message, and a failed POST', async () => {
    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    await decode('dl:99');
    outcome({ eventId: 'scan-1', namespace: 'nutrition', status: 'refused', ok: false, message: 'unknown density' });
    expect(await screen.findByText('unknown density')).toBeTruthy();
    api.DaysideAPI.mockRejectedValueOnce(Object.assign(new Error('HTTP 403'), { status: 403, body: { code: 'ROUTE_NOT_ALLOWED', error: 'This scanner cannot send to nutribot' } }));
    await decode('012345678905');
    expect(await screen.findByText('This scanner cannot send to nutribot')).toBeTruthy();
  });

  it('retries a network failure once with the same scanId', async () => {
    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    api.DaysideAPI.mockRejectedValueOnce(Object.assign(new Error('Network error'), { transient: true }));
    await decode('9780064400558');
    const posts = api.DaysideAPI.mock.calls.filter(([, , method]) => method === 'POST');
    expect(posts).toHaveLength(2);
    expect(posts[0][1].scanId).toBe(posts[1][1].scanId);
  });

  it('keeps the last ten scans', async () => {
    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    for (let i = 0; i < 12; i += 1) await decode(`code-${i}`);
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(screen.queryByText('code-0')).toBeNull();
    expect(screen.getByText('code-11')).toBeTruthy();
  });

  it('offers the route toggle only when the scanner allows two routes, and remembers the choice', async () => {
    const view = renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    fireEvent.click(screen.getByRole('radio', { name: 'Kitchen' }));
    expect(window.localStorage.getItem(ROUTE_STORAGE_KEY)).toBe('nutribot');
    await decode('012345678905');
    expect(api.DaysideAPI).toHaveBeenLastCalledWith('api/v1/scan/phone', expect.objectContaining({ route: 'nutribot' }), 'POST');
    view.unmount();

    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    expect(screen.getByRole('radio', { name: 'Kitchen' }).getAttribute('aria-checked')).toBe('true');
    cleanup();

    api.DaysideAPI.mockImplementation(async () => ({ ok: true, device: 'phone-scanner', routes: ['content'] }));
    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('says so, and keeps the camera off, when the user has no phone scanner', async () => {
    api.DaysideAPI.mockRejectedValue(Object.assign(new Error('HTTP 403'), { status: 403, body: { code: 'NO_SCANNER_FOR_USER' } }));
    renderPage();
    expect(await screen.findByText('No phone scanner is set up for you yet.')).toBeTruthy();
    expect(camera.args.active).toBe(false);
  });

  it('Done returns to the previous page', async () => {
    renderPage();
    await waitFor(() => expect(camera.args.active).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('home page')).toBeTruthy();
  });

  it('labels each state', () => {
    expect(scanLine({ state: 'failed' })).toBe('Not sent. Scan it again.');
    expect(scanLine({ state: 'done', ok: true, namespace: 'product' })).toBe('Food logged');
    expect(scanLine({ state: 'done', ok: false, status: 'unknown' })).toBe('Nothing happened');
  });
});
