import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

import { adaptFitnessGuard, createFitnessTransitions, fitnessBindings } from '../fitnessRuntime.js';
import { MantineProvider } from '@mantine/core';
import { WidgetPlacement } from '../../../../../__capabilities/screen-host/browser/runtime/Placement.jsx';
import { usePresentation } from '../../../../../__capabilities/screen-host/browser/runtime.mjs';
import { ScreenDataContext } from '../../../../../__capabilities/screen-host/browser/data/ScreenDataProvider.jsx';
import { capabilities } from '../../../../../shared/registration/generated/catalog.mjs';
import UpNext from '../widgets/FitnessUpNextWidget/FitnessUpNextWidget.jsx';
import Weight from '../widgets/FitnessWeightWidget/FitnessWeightWidget.jsx';
import { decide } from '../../../../../__capabilities/screen-host/portable/runtime/admission.mjs';

vi.mock("../context/FitnessContext.jsx", () => ({
  useOptionalFitnessContext: () => moduleHarness.context,
}));
const moduleHarness = vi.hoisted(() => ({ guard: null, context: {}, manifest: {}, load: vi.fn() }));
afterEach(() => { cleanup(); moduleHarness.guard = null; moduleHarness.context = {}; moduleHarness.manifest = {}; moduleHarness.load.mockClear(); });
vi.mock("../index.js", () => ({
  getModule(id) {
    moduleHarness.load(id);
    return function TestModule({ deviceId, registerCloseGuard, onClose }) {
      moduleHarness.presentation = usePresentation();
      React.useEffect(() => {
        registerCloseGuard(moduleHarness.guard);
        return () => registerCloseGuard(null);
      }, [registerCloseGuard]);
      return <div data-testid="module" data-device-id={deviceId || ''}>
        <button onClick={onClose}>Close module</button>
      </div>;
    };
  },
  getModuleManifest: () => moduleHarness.manifest,
}));
vi.mock("./FitnessModuleErrorBoundary.jsx", () => ({
  default: ({ children }) => children,
}));

import FitnessModuleContainer from "./FitnessModuleContainer.jsx";

describe('FitnessModuleContainer device identity', () => {
  it('passes the app shell fleet device id to a mounted module', () => {
    render(<FitnessModuleContainer moduleId="emulator" deviceId="garage-tv" />);
    expect(screen.getByTestId('module').getAttribute('data-device-id')).toBe('garage-tv');
  });
});


it('keeps the host mounted until its child acknowledges the final save', async () => {
  let finish; moduleHarness.guard = vi.fn(() => new Promise(done => { finish = done; }));
  const onClose = vi.fn(); render(<FitnessModuleContainer moduleId="emulator" onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: 'Close module' }));
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => finish({ status: 'ok' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});
it('does not close the host when its child cannot save', async () => {
  moduleHarness.guard = vi.fn(async () => ({ status: 'error' }));
  const onClose = vi.fn(); render(<FitnessModuleContainer moduleId="emulator" onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: 'Close module' }));
  await act(async () => {}); expect(onClose).not.toHaveBeenCalled();
});

it('requires a confirmed Fitness save', async () => {
  const guard = adaptFitnessGuard(async () => ({status:'failed'}));
  expect(await guard()).toMatchObject({allow:false});
  expect(await adaptFitnessGuard(async () => ({status:'ok'}))()).toMatchObject({allow:true});
});
it('rejects cycle-game without workout support', () => {
  expect(decide({requires:['workout'],optional:[]},
    {valid:true,access:true,room:true,supervised:true,enabled:true},[])).toBe('unavailable');
});

it('rejects a CycleGame request before loading without a workout provider', async () => {
  moduleHarness.context = null;
  const setActiveModule = vi.fn();
  const modules = createFitnessTransitions({ bindings: {}, setActiveModule });
  expect(await modules.open({id:'cycle-game'})).toBe('unavailable');
  expect(setActiveModule).not.toHaveBeenCalled();
  render(<FitnessModuleContainer moduleId="fitness:cycle-game" />);
  expect(screen.getByRole('status').textContent).toMatch(/unavailable/i);
  expect(moduleHarness.load).not.toHaveBeenCalled();
});

it('keeps CycleGame available when an optional sensor disappears', () => {
  moduleHarness.context = { isSessionActive: true, heartRate: 120 };
  const { rerender } = render(<FitnessModuleContainer moduleId="cycle_game" />);
  const { lifecycle } = moduleHarness.presentation;
  moduleHarness.context = { isSessionActive: true };
  rerender(<FitnessModuleContainer moduleId="cycle_game" />);
  expect(moduleHarness.presentation).toEqual({ lifecycle, workout: {active:true} });
  expect(lifecycle.signal.aborted).toBe(false);
});

it('holds a remote replacement through save, rejects competitors and ignores stale closes', async () => {
  const setActiveModule = vi.fn();
  const onExit = vi.fn();
  const modules = createFitnessTransitions({ bindings: { workout:{} }, setActiveModule, onExit });
  await modules.open({ id:'emulator' });
  const previous = setActiveModule.mock.calls[0][0];
  let finish;
  moduleHarness.guard = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  render(<FitnessModuleContainer moduleId={previous.id} scope={previous.scope} />);
  const enter = vi.fn();
  const replacement = modules.open({ id:'cycle_game' }, enter);
  await waitFor(() => expect(moduleHarness.guard).toHaveBeenCalledTimes(1));
  expect(await modules.open({ id:'bank' })).toBe('busy');
  expect(await modules.leave()).toBe(false);
  expect(enter).not.toHaveBeenCalled();
  expect(setActiveModule).toHaveBeenCalledTimes(1);
  finish({status:'ok'});
  expect(await replacement).toBe('ready');
  expect(enter).toHaveBeenCalledTimes(1);
  expect(setActiveModule.mock.calls[1][0].id).toBe('cycle_game');
  expect(await previous.scope.close()).toBe('stale');
  expect(onExit).not.toHaveBeenCalled();
  modules.revoke();
});

it('vetoes navigation after a rejected save and allows retry', async () => {
  const setActiveModule = vi.fn();
  const modules = createFitnessTransitions({ bindings: {workout:{}}, setActiveModule, onExit: vi.fn() });
  await modules.open({ id:'emulator' });
  const { scope } = setActiveModule.mock.calls[0][0];
  scope.guard(adaptFitnessGuard(vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({status:'ok'})));
  expect(await modules.leave()).toBe(false);
  expect(scope.signal.aborted).toBe(false);
  expect(await modules.leave()).toBe(true);
  expect(setActiveModule).toHaveBeenLastCalledWith(null);
});

it.each(['unmount', 'change'])('ignores a late final save after %s', async action => {
  let finish;
  moduleHarness.guard = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const onClose = vi.fn();
  const view = render(<FitnessModuleContainer moduleId="emulator" onClose={onClose} />);
  fireEvent.click(screen.getByText('Close module'));
  fireEvent.click(screen.getByText('Close module'));
  expect(moduleHarness.guard).toHaveBeenCalledTimes(1);
  if (action === 'unmount') view.unmount();
  else view.rerender(<FitnessModuleContainer moduleId="cycle_game" onClose={onClose} />);
  await act(async () => finish({status:'ok'}));
  expect(onClose).not.toHaveBeenCalled();
});

it('removes Weight independently and sends one Up Next item to the Fitness queue', () => {
  const onPlay = vi.fn();
  const workout = { dispose: vi.fn() };
  const host = { bindings: fitnessBindings({ onPlay, workout }) };
  const primary = {content_id:'plex:42', title:'Practice', duration:12};
  const store = { weight: {'2026-01-01':{lbs:145}}, dashboard:{dashboard:{curated:{up_next:{primary}}}} };
  const stopped = vi.fn();
  function Probe() {
    const { lifecycle, data } = usePresentation();
    React.useEffect(() => lifecycle.own(stopped), [lifecycle]);
    expect(data.read('dashboard')).toBeUndefined();
    return <Weight />;
  }
  function panel(name, child) {
    const {requires, optional, inputs} = capabilities[name].widget;
    return <WidgetPlacement name={name} host={host} meta={{requires, optional, dataSources:inputs}}>
      {child}
    </WidgetPlacement>;
  }
  const layout = show => <MantineProvider><ScreenDataContext.Provider value={store}>
    {show && panel('fitness:weight', <Probe />)}
    {panel('fitness:upnext', <UpNext />)}
  </ScreenDataContext.Provider></MantineProvider>;
  const view = render(layout(true));
  expect(screen.getByText('145.0')).toBeTruthy();
  view.rerender(layout(false));
  expect(stopped).toHaveBeenCalledTimes(1);
  expect(workout.dispose).not.toHaveBeenCalled();
  fireEvent.pointerDown(screen.getByText('Play'));
  expect(onPlay).toHaveBeenCalledTimes(1);
  expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({id:'42',contentSource:'plex',type:'episode'}));
});

it('returns to the original menu just once when a child exit wins a navigation race', async () => {
  const setActiveModule = vi.fn();
  const onExit = vi.fn();
  const modules = createFitnessTransitions({ bindings: {workout:{}}, setActiveModule, onExit });
  await modules.open({id:'emulator'});
  const { scope } = setActiveModule.mock.calls[0][0];
  let finish;
  scope.guard(adaptFitnessGuard(() => new Promise(resolve => { finish = resolve; })));
  const close = scope.close();
  const navigate = modules.leave();
  finish({status:'ok'});
  expect(await close).toBe('closed');
  expect(await navigate).toBe(false);
  expect(onExit).toHaveBeenCalledTimes(1);
});

it('cancels remote replacement on host teardown', async () => {
  const setActiveModule = vi.fn();
  const modules = createFitnessTransitions({bindings:{workout:{}}, setActiveModule, onExit:vi.fn()});
  await modules.open({id:'emulator'});
  const {scope} = setActiveModule.mock.calls[0][0];
  let finish;
  scope.guard(adaptFitnessGuard(() => new Promise(resolve => { finish = resolve; })));
  const enter = vi.fn();
  const replacement = modules.open({id:'cycle_game'}, enter);
  await waitFor(() => expect(finish).toBeDefined());
  modules.revoke();
  finish({status:'ok'});
  expect(await replacement).toBe('stale');
  expect(enter).not.toHaveBeenCalled();
  expect(setActiveModule).toHaveBeenCalledTimes(1);
});

async function schoolFixture(segments = [{kind:'saved-workout', workoutId:'demo'}]) {
  const setActiveModule = vi.fn();
  const modules = createFitnessTransitions({bindings:{workout:{}}, setActiveModule, onExit:vi.fn()});
  await modules.open({id:'emulator'});
  const {scope} = setActiveModule.mock.calls[0][0];
  const save = vi.fn(async () => ({allow:true}));
  scope.guard(save);
  const request = {
    loadPlan: async () => ({segments}),
    accept: vi.fn(async () => ({status:'accepted'})),
    enter: vi.fn(),
    loadVideo: vi.fn(async segment => ({ id: segment.sourceId })),
    play: vi.fn(),
  };
  return { modules, request, scope, save, setActiveModule };
}

it.each([
  {segments:[]}, {segments:[{kind:'saved-workout'}]}, {segments:[{kind:'plex-video',sourceId:' '}]},
])('keeps the module for invalid School segments $segments', async ({segments}) => {
  const {modules, request, scope, save} = await schoolFixture(segments);
  expect(await modules.launchSchool(request)).toBe('invalid');
  expect(request.accept).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(scope.signal.aborted).toBe(false);
});

it('keeps the current module on School acceptance failure', async () => {
  const {modules, request, scope, save} = await schoolFixture([{kind:'plex-video',sourceId:'10'}]);
  request.accept.mockRejectedValueOnce(new Error('offline'));
  await expect(modules.launchSchool(request)).rejects.toThrow('offline');
  request.accept.mockResolvedValueOnce({status:'assessed'});
  expect(await modules.launchSchool(request)).toBe('denied');
  expect(save).not.toHaveBeenCalled();
  expect(scope.signal.aborted).toBe(false);
  expect(request.play).not.toHaveBeenCalled();
  expect(await modules.launchSchool(request)).toBe('ready');
  expect(request.play).toHaveBeenCalledTimes(1);
});

it('reserves the slot during School acceptance and replaces once after confirmation', async () => {
  const {modules, request, scope, save, setActiveModule} = await schoolFixture();
  let finish;
  request.accept.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const result = modules.launchSchool(request);
  await waitFor(() => expect(finish).toBeDefined());
  expect(await modules.open({id:'bank'})).toBe('busy');
  expect(await modules.launchSchool(request)).toBe('busy');
  expect(await modules.leave()).toBe(false);
  expect(scope.signal.aborted).toBe(false);
  expect(save).not.toHaveBeenCalled();
  finish({status:'accepted'});
  expect(await result).toBe('ready');
  expect(save).toHaveBeenCalledTimes(1);
  expect(setActiveModule).toHaveBeenCalledTimes(2);
  expect(setActiveModule.mock.calls[1][0]).toMatchObject({id:'fitness_instruction', config:{initialWorkoutId:'demo'}});
  expect(request.enter).toHaveBeenCalledTimes(1);
});

it('keeps the active module when a save vetoes an accepted School launch', async () => {
  const { modules, request, scope, save } = await schoolFixture();
  save.mockResolvedValueOnce({ allow: false });
  expect(await modules.launchSchool(request)).toBe('blocked');
  expect(scope.signal.aborted).toBe(false);
  expect(request.enter).not.toHaveBeenCalled();
});

it('ignores a late School acceptance after host teardown', async () => {
  const { modules, request, save } = await schoolFixture();
  let finish;
  request.accept.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const result = modules.launchSchool(request);
  await waitFor(() => expect(finish).toBeDefined());
  modules.revoke();
  finish({status: 'accepted'});
  expect(await result).toBe('stale');
  expect(request.enter).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('leaves the current module and queue alone if a later School video fails after acceptance', async () => {
  const segments = ['10', '20'].map(sourceId => ({ kind: 'plex-video', sourceId }));
  const { modules, request, scope, save, setActiveModule } = await schoolFixture(segments);
  request.loadVideo.mockResolvedValueOnce({ id: '10' }).mockResolvedValueOnce(null);
  expect(await modules.launchSchool(request)).toBe('unavailable');
  expect(request.accept).toHaveBeenCalledTimes(1);
  expect(request.loadVideo).toHaveBeenCalledTimes(2);
  expect(scope.signal.aborted).toBe(false);
  expect(setActiveModule).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  expect(request.play).not.toHaveBeenCalled();
  request.loadVideo.mockRejectedValueOnce(new Error('offline'));
  await expect(modules.launchSchool(request)).rejects.toThrow('offline');
  expect(scope.signal.aborted).toBe(false);
  expect(request.play).not.toHaveBeenCalled();
  expect(await modules.launchSchool(request)).toBe('ready');
  expect(request.play).toHaveBeenCalledExactlyOnceWith({segments}, [{id:'10'}, {id:'20'}]);
});

it('gives the whole area to a module that asks for it, and the usual gutter to the rest', () => {
  const box = () => document.querySelector('.fitness-module-container');
  render(<FitnessModuleContainer moduleId="emulator" />);
  expect(box().classList.contains('is-full-bleed')).toBe(false);
  cleanup();
  moduleHarness.manifest = { fullBleed: true };
  render(<FitnessModuleContainer moduleId="emulator" />);
  expect(box().classList.contains('is-full-bleed')).toBe(true);
});
