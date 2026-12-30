// @vitest-environment dayside-dom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { registerActivity, runActivityControl } from '../../../__capabilities/screen-host/browser/activity.mjs';
import { ActivityControls } from '../../../__app_modules/media/media-library/browser/fleet/ActivityControls.jsx';
import { WorkoutPublisher } from '../../../__app_modules/wellness/fitness/browser/hooks/fitness/workoutActivity.js';
import { useCallActivity } from '../../../__app_modules/household/homeline/browser/call/useCallController.js';
import CameraOverlay from '../../../__app_modules/household/camera/browser/CameraOverlay.jsx';
import { PianoActivity, PianoGameLeave } from '../../../__app_modules/learning/piano/browser/PianoActivity.jsx';
import { PianoGameActivity } from '../../../__app_modules/learning/piano/browser/PianoGameActivity.jsx';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';
import { project } from '../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs';
import { controlsOf } from '../../../shared/contracts/device-activity/contexts.mjs';
import { readSnapshot, register, validate } from '../../../shared/contracts/device-activity/registry.mjs';
import { ActivityView } from '../../../__app_modules/media/media-library/browser/fleet/ActivityView.jsx';
import { companionView, readActivity } from '../../../__capabilities/screen-host/browser/companion/companionView.js';
import { UpNextView } from '../../../__capabilities/screen-host/browser/companion/UpNextView.jsx';
import { progressText } from '../../../frontend/src/lib/deviceActivity/progress.js';
import { entries } from '../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { controlsOn, nowOn } from '../../../__backend/src/5_composition/modules/deviceRegistry.mjs';
import { createDeviceCommands } from '../../../__backend/src/5_composition/modules/deviceCommands.mjs';
import { buildCommandEnvelope, validateCommandEnvelope } from '../../../shared/contracts/media/envelopes.mjs';
import { DaysideAPI } from '../../../frontend/src/lib/api.mjs';

vi.mock('../../../frontend/src/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }));
vi.mock('../../../__app_modules/household/camera/browser/CameraRenderer.jsx', () => ({ default: () => null }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const may = { canView: () => true, canControl: () => true, canViewItem: () => true };
/** What a reader of the station gets of everything on this page. */
function read(reader = may, view = 'detail') {
  const now = Date.now();
  const activities = [...entries.values()].map(({ value: { sample, ...entry } }) => ({ ...entry, ...sample?.(now), id: entry.id, version: 1,
    label: entry.label, primary: true, ...(entry.contexts && { contexts: entry.contexts }) }));
  const service = new DeviceActivityService();
  const lease = service.open({ deviceId: 'tv', connectionId: 'a', slot: 'browser', instanceId: 'page', generation: 1 });
  service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: activities.slice(-1) });
  return { service, page: project(service.current('tv'), reader, view) };
}

it('an app of any kind offers its controls by itself: no reader or station knows the app', async () => {
  const run = vi.fn();
  const handle = registerActivity({ schema: 'app.running', label: 'Kite', payload: { appId: 'kite' }, focused: true,
    controls: [{ id: 'reel-in', label: 'Reel in', run }, { id: 'cut', label: 'Cut the line', confirm: true, run }, { id: 'loop', label: 'Loop', available: false, run }] });
  const { service, page } = read();
  const [entry] = page.activities;
  expect(validate(service.current('tv').activities[0])).toBe(true);
  expect(controlsOf(entry)).toEqual([{ id: 'reel-in', label: 'Reel in' }, { id: 'cut', label: 'Cut the line', confirm: true }, { id: 'loop', label: 'Loop', available: false }]);
  expect(service.controlFor('tv', entry.id, 'cut')).toEqual({ id: 'cut', label: 'Cut the line', confirm: true });
  expect(service.controlFor('tv', 'other', 'cut')).toBeUndefined();

  render(<ActivityControls deviceId="tv" activity={page} />);
  await act(async () => { fireEvent.click(screen.getByText('Reel in')); });
  expect(DaysideAPI).toHaveBeenLastCalledWith('api/v1/device/tv/activity-control', { commandId: expect.any(String), activityId: entry.id, action: 'reel-in' }, 'POST');
  expect(screen.getByText('Loop').closest('button').disabled).toBe(true);
  fireEvent.click(screen.getByText('Cut the line'));
  expect(DaysideAPI).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.click(screen.getByText('Yes, cut the line')); });
  expect(DaysideAPI).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ action: 'cut', confirmed: true }), 'POST');

  expect(await runActivityControl({ activityId: entry.id, action: 'reel-in' })).toEqual({ ok: true });
  expect(run).toHaveBeenCalledTimes(1);
  expect(await runActivityControl({ activityId: entry.id, action: 'loop' })).toMatchObject({ ok: false, code: 'CONTROL_UNAVAILABLE' });
  handle.dispose();
  expect(await runActivityControl({ activityId: entry.id, action: 'reel-in' })).toMatchObject({ ok: false, code: 'ACTIVITY_ENDED' });
});

it('lets the operator of the devices list and do them, in a command the screen accepts', async () => {
  const handle = registerActivity({ schema: 'app.running', label: 'Kite', payload: { appId: 'kite', secret: 1 }, controls: [{ id: 'cut', label: 'Cut', confirm: true, run() {} }] });
  const { service } = read();
  let sent;
  const commands = createDeviceCommands({ reports: { latest: () => null }, configService: {}, readControls: id => controlsOn(service, id), sessions: { activity: async (targetDevice, { commandId, origin, ...params }) => {
    sent = buildCommandEnvelope({ targetDevice, command: 'activity', commandId, params, origin });
    return { ok: true };
  } } });
  expect(await commands.run({ deviceId: 'tv', action: 'controls' })).toEqual({ state: 'done', result: { on: 'Kite', controls: [{ id: 'cut', label: 'Cut', confirm: true }] } });
  expect(await commands.run({ deviceId: 'tv', action: 'do', params: { control: 'cut', confirmed: true }, by: 'service:keys' })).toEqual({ state: 'done', result: { done: 'cut' } });
  expect(validateCommandEnvelope(sent)).toEqual({ valid: true, errors: [] });
  expect(await commands.run({ deviceId: 'other', action: 'controls' })).toEqual({ state: 'done', result: { on: null, controls: [] } });
  handle.dispose();
});

it('says what is lost before it asks, and afterwards what the screen says of it, also once the app has gone', async () => {
  const lost = 'The kite is not kept.';
  const handle = registerActivity({ schema: 'app.running', label: 'Kite', payload: { appId: 'kite' }, focused: true,
    controls: [{ id: 'cut', label: 'Cut', confirm: true, warning: lost, run: () => ({ ok: true, note: 'It is in the tree.', other: 1 }) }] });
  const { service, page } = read();
  expect(validate(service.current('tv').activities[0])).toBe(true);
  expect(controlsOf(page.activities[0])).toEqual([{ id: 'cut', label: 'Cut', confirm: true, warning: lost }]);
  const view = render(<ActivityControls deviceId="tv" activity={page} />);
  expect(screen.queryByText(lost)).toBeNull();
  fireEvent.click(screen.getByText('Cut'));
  expect(screen.getByText(lost)).toBeTruthy();
  DaysideAPI.mockResolvedValueOnce(await runActivityControl({ activityId: page.activities[0].id, action: 'cut' }));
  await act(async () => { fireEvent.click(screen.getByText('Yes, cut')); });
  view.rerender(<ActivityControls deviceId="tv" activity={{ ...page, activities: [] }} />);
  expect(screen.getByRole('status').textContent).toBe('It is in the tree.');
  view.rerender(<ActivityControls deviceId="other" activity={{ ...page, activities: [] }} />);
  expect(screen.queryByRole('status')).toBeNull();
  handle.dispose();
});

it('keeps them from the short view and from a reader who may not work the screen', () => {
  const handle = registerActivity({ schema: 'app.running', label: 'Kite', payload: { appId: 'kite' }, controls: [{ id: 'a', label: 'A', run() {} }] });
  expect(controlsOf(read(may, 'summary').page.activities[0])).toEqual([]);
  expect(controlsOf(read({ ...may, canControl: () => false }).page.activities[0])).toEqual([]);
  handle.dispose();
});

const only = async () => {
  const [entry] = read().page.activities;
  return { controls: controlsOf(entry), run: action => runActivityControl({ activityId: entry.id, action }) };
};
const Call = ({ hangUp }) => { useCallActivity({ value: 'connected', media: { audio: true, video: true } }, hangUp); return null; };

it('a workout, a call, a camera and a piano game each offer the way out they already had', async () => {
  const done = vi.fn(() => true);
  const session = { sessionId: 's1', startTime: Date.now(), isActive: true, sessionActive: true };
  render(<WorkoutPublisher session={session} roster={[]} onEnd={done} />);
  let at = await only();
  expect(at.controls).toEqual([{ id: 'end', label: 'End workout', confirm: true }]);
  expect(await at.run('end')).toEqual({ ok: true });
  cleanup();
  render(<Call hangUp={done} />);
  at = await only();
  expect(at.controls).toEqual([{ id: 'end', label: 'Hang up', confirm: true }]);
  await at.run('end');
  cleanup();
  render(<CameraOverlay cameraId="door" dismiss={done} />);
  at = await only();
  expect(at.controls).toEqual([{ id: 'close', label: 'Close' }]);
  await at.run('close');
  cleanup();
  render(<PianoActivity mode="games"><PianoGameLeave.Provider value={done}><PianoGameActivity gameId="tetris" phase="playing" /></PianoGameLeave.Provider></PianoActivity>);
  const game = [...entries.values()].find(({ value }) => value.schema === 'game.session').value;
  expect(controlsOf(game)).toEqual([{ id: 'leave', label: 'Leave game', confirm: true }]);
  await runActivityControl({ activityId: game.id, action: 'leave' });
  expect(done).toHaveBeenCalledTimes(4);
});

// The phone runs the same kind of case (reader-cases.json, 'a kind nobody has seen').
it('a new kind is declared in the contract and nowhere else, and every viewer shows how far it is and works it', async () => {
  register({ schema: 'puzzle.session', version: 1, required: ['title'], optional: [], validate: p => typeof p.title === 'string' });
  const run = vi.fn();
  const handle = registerActivity({ schema: 'puzzle.session', label: 'Puzzle', payload: { title: 'Harbour' }, focused: true,
    progress: [{ key: 'pieces', kind: 'rounds', unit: 'rounds', direction: 'up', current: 2, total: 5, rate: 0, advancing: false, label: 'Corners' }],
    controls: [{ id: 'hint', label: 'Give a hint', run }] });
  const { service, page } = read();

  // The Devices page
  const devices = render(<><ActivityView snapshot={{ ...page, status: {}, lastContactAt: Date.now() }} /><ActivityControls deviceId="tv" activity={page} /></>);
  expect(devices.container.textContent).toMatch(/Puzzle.*Round 2 of 5/);
  expect(screen.getByText('Give a hint')).toBeTruthy();
  devices.unmount();

  // The monitor beside the TV reads the short view
  const activity = readActivity(readSnapshot(read(may, 'summary').page).activities[0]);
  expect(companionView({ lead: 'other', activity, config: { default: 'show' } })).toBe('next');
  const monitor = render(<UpNextView activity={activity} items={[]} readAt={Date.now()} />);
  expect(monitor.container.textContent).toMatch(/Puzzle.*Round 2 of 5/);
  monitor.unmount();

  // The terminal
  const now = nowOn(service, 'tv');
  expect([now.state, now.title, progressText(now.progress)]).toEqual(['showing', 'Puzzle', 'Round 2 of 5']);
  expect(controlsOn(service, 'tv').controls).toEqual([{ id: 'hint', label: 'Give a hint' }]);

  expect(await runActivityControl({ activityId: page.activities[0].id, action: 'hint' })).toEqual({ ok: true });
  expect(run).toHaveBeenCalledTimes(1);
  handle.dispose();
});
