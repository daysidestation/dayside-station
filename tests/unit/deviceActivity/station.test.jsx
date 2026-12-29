// @vitest-environment dayside-dom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { StationApp, useStationSnapshot } from '../../../__capabilities/screen-host/browser/station.mjs';
import { RouteActivity, DeviceStatePublisher, useDeviceActivity } from '../../../__capabilities/screen-host/browser/publishers.mjs';
import { getPlayerSessionRegistry } from '../../../__capabilities/playback/browser/sessions.mjs';
import { PianoActivity } from '../../../__app_modules/learning/piano/browser/PianoActivity.jsx';
import { ScreenSessionPublishers } from '../../../frontend/src/composition/screens/ScreenSessionPublishers.jsx';
import { daysideApiResponse } from '../../../frontend/src/lib/api.mjs';
import { deviceActivityReader } from '../../../frontend/src/lib/deviceActivity/readDeviceActivity.js';

import { MemoryRouter, Routes } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { PublicAuthContext } from '../../../frontend/src/modules/Auth/PublicAuthContext.jsx';
import { registeredRoutes, registeredStationRoutes } from '../../../frontend/src/composition/generated/Routes.jsx';
import { AccessSessionContext } from '../../../frontend/src/modules/Auth/useAccessSession.js';
import { InstructApp } from '../../../__app_modules/learning/instruct/browser/InstructApp.jsx';
import LauncherApp from '../../../frontend/src/Apps/LauncherApp.jsx';
import { notifySessionChange } from '../../../frontend/src/lib/auth.js';

vi.mock('../../../frontend/src/lib/api.mjs', async original => ({
  ...await original(), DaysideAPI: vi.fn(async () => ({})), daysideApiResponse: vi.fn(),
}));
vi.mock('../../../frontend/src/lib/deviceActivity/readDeviceActivity.js', () => ({ deviceActivityReader: vi.fn() }));

const tick = () => act(async () => vi.advanceTimersByTimeAsync(501));
afterEach(async () => {
  cleanup();
  await tick();
  vi.useRealTimers();
  vi.resetAllMocks();
});

function transport(status = 200) {
  vi.useFakeTimers();
  const calls = [];
  daysideApiResponse.mockImplementation(async (url, { data }) => {
    calls.push({ url, ...data });
    return { ok: status === 200, status, json: async () => ({ lease: url, serverTime: Date.now() }) };
  });
  return action => calls.filter(call => call.action === action);
}

function Child() {
  useDeviceActivity({ schema: 'piano.studio', focused: true, payload: { recording: false } });
  return null;
}

it.each(['screen','fitness','piano','school'])('owns one browser slot in %s', async kind => {
  const actions = transport();
  const deviceId = 'demo-' + kind;
  const tree = child => <StationApp config={{ kind, deviceId, input: null, publishState: true }}>
    {kind === 'screen' && <ScreenSessionPublishers screenId="demo" wsConfig={{ publishState: true, guardrails: { device: deviceId } }} />}
    {kind === 'fitness' && <DeviceStatePublisher deviceId={deviceId} appId="fitness" />}
    {kind === 'piano' && <PianoActivity mode="menu" />}
    {kind === 'school' && <RouteActivity appId="school" embedded />}
    {child && <StationApp config={{ deviceId: 'other' }}><RouteActivity deviceId="other" appId="nested" /><Child /></StationApp>}
  </StationApp>;
  const view = render(tree(false));
  await tick();
  view.rerender(tree(true));
  await tick();
  const primary = () => actions('replace').at(-1).report.activities.find(entry => entry.primary);
  expect(actions('open').map(call => call.slot)).toEqual(['browser']);
  expect(primary().schema).toBe('piano.studio');
  expect(getPlayerSessionRegistry().getCurrent()).toBeNull();
  const before = actions('replace').length;
  window.dispatchEvent(new Event('online'));
  await tick();
  expect(primary().schema).toBe('piano.studio');
  expect(actions('replace').length).toBeGreaterThan(before);
  expect(actions('open')).toHaveLength(1);
  view.rerender(tree(false));
  await tick();
  expect(primary().payload.appId).toBe(kind);
  expect(actions('close')).toHaveLength(0);
  view.unmount();
  await tick();
  expect(actions('close')).toHaveLength(1);
});

function Summary() {
  const { status, summary } = useStationSnapshot();
  return <span>{status}/{summary?.deviceId}</span>;
}

it('inherits demand-driven scoped reads and drops stale replies across devices', async () => {
  const actions = transport();
  let resolve, signal;
  deviceActivityReader.mockImplementation((id, options) => {
    if (id === 'east') signal = options.signal;
    return { summary: () => id === 'east' ? new Promise(done => { resolve = done; }) : Promise.resolve({ deviceId: id, revision: 1 }) };
  });
  const tree = (deviceId, read) => <StationApp config={{ kind: 'fifth', deviceId, input: null, publishState: true }}>
    {read && <Summary />}
  </StationApp>;
  const view = render(tree('east', false));
  await tick();
  expect(deviceActivityReader).not.toHaveBeenCalled();
  view.rerender(tree('east', true));
  await tick();
  view.rerender(tree('west', true));
  await tick();
  expect(signal.aborted).toBe(true);
  resolve({ deviceId: 'east' });
  await tick();
  expect(view.container.textContent).toBe('ready/west');
  expect(actions('open').map(call => call.url.split('/')[4])).toEqual(['east','west']);
});

it.each([401,403])('clears the previous summary on %s and leaves local content intact', async status => {
  const actions = transport(status);
  const summary = vi.fn().mockResolvedValueOnce({ deviceId: 'demo', revision: 2 }).mockRejectedValue({ status });
  deviceActivityReader.mockReturnValue({ summary });
  const view = render(<StationApp config={{ deviceId: 'demo', publishState: true, input: null }}>local<Summary /></StationApp>);
  await tick();
  expect(summary).toHaveBeenCalledWith(2);
  expect(view.container.textContent).toBe('localdenied/');
  expect(actions('replace')).toHaveLength(0);
  summary.mockResolvedValue({ deviceId: 'demo', revision: 3 });
  act(() => notifySessionChange());
  await tick();
  expect(view.container.textContent).toBe('localready/demo');
});

it.each([{ deviceId: 'demo' }, { deviceId: null, publishState: true }])('keeps disabled and unidentified roots local', async config => {
  const actions = transport();
  render(<StationApp config={{ ...config, input: null }}><RouteActivity appId="nested" /></StationApp>);
  await tick();
  expect(actions('open')).toHaveLength(0);
});

function installedPage(path, session, api, SchoolWorkspace) {
  return render(<MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <MantineProvider><PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped', householdId: 'home' }, featuresOff: [], reload: vi.fn() }}>
      <AccessSessionContext.Provider value={{ householdId: 'home', personId: 'adult', sessionId: 'sid', state: 'signed-in', ...session }}>
        <Routes>
          {registeredRoutes({ InstructApp: () => <InstructApp api={api} SchoolWorkspace={SchoolWorkspace} />, StationEntry: () => <RouteActivity appId="root"><LauncherApp /></RouteActivity> })}
          {registeredStationRoutes({ SchoolDeepLinkRedirect: React.Fragment, ScreenRoute: React.Fragment })}
        </Routes>
      </AccessSessionContext.Provider>
    </PublicAuthContext.Provider></MantineProvider>
  </MemoryRouter>);
}

it.each([['/school/teacher', '.instruct-tools', 'instruct'], ['/', '.station-directory', 'root']])(
  'keeps the installed page on %s outside the station shell', async (path, selector, appId) => {
    const actions = transport();
    const native = vi.fn(() => null);
    const view = installedPage(path, { accountId: 'admin', apps: ['admin', 'instruct'] }, { checkAccess: async () => true }, native);
    await tick();
    expect(view.container.querySelector(selector)).toBeTruthy();
    if (appId === 'instruct') expect(native).toHaveBeenCalled();
    expect(view.container.querySelector('[data-station]')).toBeNull();
    expect(actions('replace').at(-1).report.activities.find(a => a.primary).payload.appId).toBe(appId);
  });

it.each(['/instruct', '/school/teacher', '/school/teacher-next'])(
  'keeps restricted entry on %s in assigned courses outside the station shell', async path => {
    const actions = transport();
    const native = vi.fn(() => null);
    const socket = { send: vi.fn(), close: vi.fn() };
    const api = {
      checkAccess: vi.fn(),
      activitySocket: () => socket,
      assigned: async () => ({ courses: [{ runId: 'run', participantId: 'sam', name: 'Sam', discipline: 'piano', title: 'Scales' }] }),
    };
    const view = installedPage(path, { accountId: 'mentor', apps: ['instruct'] }, api, native);
    act(() => socket.onopen());
    await tick();
    expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: 'watch' }));
    expect(view.getByText('Scales')).toBeTruthy();
    for (const label of ['Tools', 'People', 'Today', 'Live', 'Library', 'Manage curriculum']) {
      expect(view.queryByText(label)).toBeNull();
    }
    expect(api.checkAccess).not.toHaveBeenCalled();
    expect(native).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-station]')).toBeNull();
    expect(actions('replace').at(-1).report.activities.find(a => a.primary).payload.appId).toBe('instruct');
  });

it('keeps configured screen names separate from their publishing devices', async () => {
  const actions = transport();
  const screen = (screenId, deviceId, publishState) => <StationApp config={{ kind: 'screen', screen: screenId, deviceId, input: null, publishState }}>
    <ScreenSessionPublishers screenId={screenId} wsConfig={{ publishState, guardrails: { device: deviceId } }} />
  </StationApp>;
  const view = render(screen('blue', 'panel-a', true));
  await tick();
  view.rerender(screen('green', 'panel-b', true));
  await tick();
  view.rerender(screen('red', 'panel-c', false));
  await tick();
  expect(actions('open').map(call => call.url.split('/')[4])).toEqual(['panel-a', 'panel-b']);
  expect(actions('replace').map(call => call.report.activities[0].payload.mode)).toEqual(['blue', 'green']);
  expect(actions('close').map(call => call.lease)).toEqual(actions('open').map(call => call.url));
});
