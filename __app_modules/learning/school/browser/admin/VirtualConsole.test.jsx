import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PublicAuthContext } from '#frontend/modules/Auth/PublicAuthContext.jsx';
import VirtualConsole from './VirtualConsole.jsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

it('dispatches a scan once and skips the post-scan refresh after leaving the console', async () => {
  const scan = Promise.withResolvers();
  const paths = [];
  vi.stubGlobal('fetch', vi.fn((url, options) => {
    const path = new URL(url, location.href).pathname.split('/').pop();
    paths.push([options.method, path]);
    if (path === 'scan') return scan.promise;
    return Promise.resolve(reply(path === 'status' ? { devices: { scanner: { present: true } } } : {}));
  }));
  const view = render(<VirtualConsole />);
  fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'sch:test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
  view.unmount();
  await act(async () => scan.resolve(reply({})));
  expect(paths).toEqual([['GET', 'status'], ['GET', 'captures'], ['GET', 'playback'], ['POST', 'scan']]);
});

it('recovers from disabled status on the next poll and keeps a rejected scan visible through refresh', async () => {
  vi.useFakeTimers();
  let wired = false;
  let scans = 0;
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    const path = new URL(url, location.href).pathname.split('/').pop();
    if (path === 'status') return wired
      ? reply({ devices: { scanner: { present: true } } })
      : reply({ error: 'Not wired' }, 404);
    if (path === 'scan') {
      scans++;
      expect(options.method).toBe('POST');
      expect(JSON.parse(options.body)).toEqual({ code: 'sch:test', device: 'virtual-console' });
      return reply({ error: 'Scanner offline', code: 'OFFLINE' }, 409);
    }
    return reply({});
  }));
  try {
    await act(async () => { render(<VirtualConsole />); });
    expect(screen.getByText('Virtual device console is off')).toBeVisible();
    wired = true;
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'sch:test' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Scan' })));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' })));
    expect(screen.getByText('scan: Scanner offline')).toBeVisible();
    expect(scans).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it('lets a pending read finish across visible ticks and refreshes once on foreground return', async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const heldStatus = Promise.withResolvers();
  let statusReads = 0;
  vi.stubGlobal('fetch', vi.fn(async url => {
    const path = new URL(url, location.href).pathname.split('/').pop();
    if (path !== 'status') return reply({});
    statusReads++;
    return statusReads === 1 ? heldStatus.promise : reply({ devices: {} });
  }));
  try {
    await act(async () => { render(<VirtualConsole />); });
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    expect(statusReads).toBe(1);
    await act(async () => heldStatus.resolve(reply({ devices: { scanner: { present: true } } })));
    expect(screen.getByRole('button', { name: 'Scan' })).toBeVisible();

    visibility.mockReturnValue('hidden');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    expect(statusReads).toBe(1);

    visibility.mockReturnValue('visible');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(statusReads).toBe(2);
  } finally {
    visibility.mockRestore();
    vi.useRealTimers();
  }
});

it('is one page with the other virtual devices in the demo household', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<PublicAuthContext.Provider value={{ data: {}, demo: true }}><MemoryRouter initialEntries={['/admin/school/virtual-console']}><Routes>
    <Route path="/admin/school/virtual-console" element={<VirtualConsole />} /><Route path="/admin/virtual-devices" element={<h1>Virtual devices</h1>} />
  </Routes></MemoryRouter></PublicAuthContext.Provider>);
  expect(screen.getByRole('heading', { name: 'Virtual devices' })).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

const loadingInfo = vi.hoisted(() => vi.fn());
vi.mock('#frontend/lib/ui/createAppLogger.js', () => ({
  createAppLogger: () => ({ info: loadingInfo, debug() {}, warn() {}, child: () => ({ info: loadingInfo, debug() {}, warn() {} }) }),
}));

const completions = () => loadingInfo.mock.calls.filter(([event, data]) =>
    event === 'ui.loading.complete' && data.componentId === 'SchoolDevices' && data.regionId === 'content').map(([, data]) => data);

it('settles one SchoolDevices wait per attempt through failure and empty retry', async () => {
  loadingInfo.mockClear();
  const held = Promise.withResolvers();
  vi.stubGlobal('fetch', vi.fn(async url => String(url).endsWith('/status') ? held.promise : reply({})));
  render(<StrictMode><VirtualConsole /></StrictMode>);
  expect(document.querySelector('.ds-slot--loading')).toBeTruthy();
  held.resolve(reply({}, 503));
  await screen.findByRole('alert');
  vi.stubGlobal('fetch', vi.fn(async () => reply({}, 404)));
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Virtual device console is off');
  const events = completions();
  expect(events.map(e => [e.waitType, e.outcome, e.missing])).toEqual([['api', 'failed', false], ['api', 'empty', false]]);
  expect(new Set(events.map(e => e.waitId)).size).toBe(2);
});

it('keeps SchoolDevices data through a transient refresh failure and clears it on refusal', async () => {
  loadingInfo.mockClear();
  let status = () => reply({ devices: { scanner: { lastScan: { code: 'test-code' } } } });
  vi.stubGlobal('fetch', vi.fn(async url => String(url).endsWith('/status') ? status() : reply({})));
  render(<VirtualConsole />);
  await screen.findByText('test-code');
  const held = Promise.withResolvers();
  status = () => held.promise;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(screen.getByText('test-code')).toBeVisible();
  await act(async () => held.reject(new Error('offline')));
  expect(screen.getByText('test-code')).toBeVisible();
  status = () => reply({}, 403);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(screen.queryByText('test-code')).toBeNull());
  expect(completions().map(e => [e.waitType, e.outcome])).toEqual([
    ['api', 'loaded'], ['refresh', 'failed'], ['refresh', 'failed'],
  ]);
});

it('keeps a known capture through a failed read, dismisses the warning and removes the capture on refusal', async () => {
  loadingInfo.mockClear();
  let code = 200;
  vi.stubGlobal('fetch', vi.fn(async url => String(url).endsWith('/captures')
    ? reply({ captures: [{ kind: 'thermal', id: 'receipt', transcript: 'sch:known' }] }, code)
    : reply({ devices: {} })));
  render(<VirtualConsole />);
  await screen.findByText('sch:known');
  code = 503;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByText("Couldn't refresh all devices")).toBeNull();
  expect(screen.getByText('sch:known')).toBeVisible();
  code = 403;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.queryByText('sch:known')).toBeNull());
  expect(completions().map(e => [e.waitType, e.outcome])).toEqual([
    ['api', 'loaded'], ['refresh', 'failed'], ['refresh', 'failed'],
  ]);
});

for (const resource of ['captures', 'playback']) {
  it.each(['status', 'refusal'])('clears refused ' + resource + ' independently when %s settles first', async first => {
    const status = Promise.withResolvers();
    const secondary = Promise.withResolvers();
    const known = {
      captures: { captures: [{ kind: 'thermal', id: 'receipt', transcript: 'sch:receipt' }] },
      playback: { dispatches: [{ dispatchId: 'dispatch', target: 'TV', contentId: 'lesson' }] },
      status: { devices: {} },
    };
    let refreshing = false;
    vi.stubGlobal('fetch', vi.fn(async url => {
      const part = String(url).split('/').pop();
      if (refreshing && part === 'status') return status.promise;
      if (refreshing && part === resource) return secondary.promise;
      return reply(known[part]);
    }));
    render(<VirtualConsole />);
    await screen.findByText('sch:receipt');
    expect(screen.getByText('TV · lesson')).toBeVisible();
    refreshing = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    if (first === 'status') await act(async () => status.resolve(reply({}, 503)));
    await act(async () => secondary.resolve(reply({}, 403)));
    expect(screen.queryByText(resource === 'captures' ? 'sch:receipt' : 'TV · lesson')).toBeNull();
    expect(screen.getByText(resource === 'captures' ? 'TV · lesson' : 'sch:receipt')).toBeVisible();
    if (first === 'refusal') await act(async () => status.resolve(reply({}, 503)));
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  });
}

it('reports a failed recheck of a disabled console and lets Retry restore the devices', async () => {
  loadingInfo.mockClear();
  let code = 404;
  vi.stubGlobal('fetch', vi.fn(async url => String(url).endsWith('/status') ? reply({ devices: {} }, code) : reply({})));
  render(<VirtualConsole />);
  await screen.findByText('Virtual device console is off');
  code = 503;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' })));
  expect(screen.getByText('Virtual device console is off')).toBeVisible();
  expect(completions().at(-1)).toMatchObject({ waitType: 'refresh', outcome: 'failed' });
  code = 200;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByLabelText('Code');
  expect(completions().at(-1)).toMatchObject({ waitType: 'refresh', outcome: 'loaded' });
});

it('ignores a late refusal from an earlier console refresh after a successful retry', async () => {
  const held = Promise.withResolvers();
  let failing = true;
  vi.stubGlobal('fetch', vi.fn(async url => {
    if (String(url).endsWith('/captures')) return failing ? held.promise
      : reply({ captures: [{ kind: 'thermal', id: 'fresh', transcript: 'sch:fresh' }] });
    return reply({}, failing && String(url).endsWith('/status') ? 503 : 200);
  }));
  render(<VirtualConsole />);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  failing = false;
  fireEvent.click(retry);
  await screen.findByText('sch:fresh');
  await act(async () => held.resolve(reply({}, 403)));
  expect(screen.getByText('sch:fresh')).toBeVisible();
});
