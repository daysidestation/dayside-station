import React, { useEffect } from 'react';
import { act, render } from '@testing-library/react';
import { vi } from 'vitest';
import { RoomContext } from '../../../frontend/src/composition/screens/RoomContext.js';
import AppContainer, { createAppHost } from '../../../frontend/src/modules/AppContainer/AppContainer.jsx';
import { usePresentation } from '../../../__capabilities/screen-host/browser/runtime.mjs';
import { createFitnessTransitions } from '../../../__app_modules/wellness/fitness/browser/fitnessRuntime.js';
import FitnessModuleContainer from '../../../__app_modules/wellness/fitness/browser/player/FitnessModuleContainer.jsx';

vi.mock('../../../shared/registration/generated/catalog.mjs', async importOriginal => {
  const catalog = await importOriginal();
  const launch = {
    modes: ['standalone', 'agenda', 'fitness'],
    requires: ['camera', 'input', 'data'], optional: ['microphone'],
  };
  return { ...catalog, capabilities: {
    ...catalog.capabilities,
    'test-call': { launch: { ...launch, key: 'test-call' } },
    'fitness:test-call': { launch: { ...launch, key: 'fitness:test-call' } },
  }};
});
vi.mock('../../../frontend/src/composition/screens/RoomContext.js', async importOriginal => {
  const room = await importOriginal();
  return { ...room, useRoomApp: () => React.useContext(room.RoomContext).allowed };
});
vi.mock('../../../frontend/src/lib/logging/singleton.js', () => ({ getChildLogger: () => ({ info() {} }) }));
vi.mock('../../../frontend/src/lib/appRegistry.js', () => {
  const entry = { component: async () => ({ default: Call }) };
  return { getApp: id => id === 'test-call' ? entry : null };
});
vi.mock('../../../__app_modules/wellness/fitness/browser/index.js', () => ({
  getModule: () => Call, getModuleManifest: () => ({}),
}));
vi.mock('../../../__app_modules/wellness/fitness/browser/context/FitnessContext.jsx', () => ({
  useOptionalFitnessContext: () => null,
}));
vi.mock('../../../__app_modules/wellness/fitness/browser/player/FitnessSidebar.jsx', () => ({default: () => null}));
vi.mock('../../../__app_modules/household/supervision/browser/index.js',
  () => import('../../../__app_modules/household/supervision/browser/ActivityScope.jsx'));
vi.mock('../../../__capabilities/screen-host/browser/publishers.mjs', () => ({ RouteActivity: () => null }));

function Call() {
  const { camera, microphone, input, data, lifecycle } = usePresentation();
  useEffect(() => {
    lifecycle.own(camera.start());
    if (microphone) lifecycle.own(microphone.start());
    lifecycle.own(input.subscribe(camera.record));
    lifecycle.own(data.subscribe(camera.record));
  }, [camera, microphone, input, data, lifecycle]);
  return null;
}

function stream() {
  const listeners = new Set();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(value) { for (const listener of listeners) listener(value); },
  };
}

export function mountHost(kind, { camera = true, microphone = false } = {}) {
  const tracks = new Set();
  const received = [];
  const queue = ['host-item'];
  function start() {
    const track = {};
    tracks.add(track);
    return () => tracks.delete(track);
  }
  const bindings = {
    input: stream(), data: stream(), playback: { dispose: () => queue.splice(0) },
    ...(camera && { camera: { start, record: value => received.push(value) } }),
    ...(microphone && { microphone: { start } }),
  };
  const view = render(null);
  const appHost = createAppHost();
  let app;
  const fitness = kind === 'fitness' && createFitnessTransitions({
    bindings,
    setActiveModule: module => view.rerender(module &&
      <FitnessModuleContainer moduleId={module.id} scope={module.scope} bindings={bindings} />),
    onExit: () => {},
  });
  return {
    async open(id) {
      if (fitness) {
        let decision;
        await act(async () => { decision = await fitness.open({ id: 'fitness:' + id }); });
        return decision;
      }
      const result = Promise.withResolvers();
      app = <AppContainer appHost={appHost} open={id} standalone={kind === 'standalone'}
        bindings={bindings} onDecision={result.resolve} />;
      await act(async () => view.rerender(
        <RoomContext.Provider value={{ allowed: true }}>{app}</RoomContext.Provider>
      ));
      return result.promise;
    },
    async dismiss() {
      await act(async () => { await (fitness ? fitness.leave() : appHost.close()); });
    },
    revoke() {
      if (fitness) act(() => fitness.revoke());
      else view.rerender(<RoomContext.Provider value={{ allowed: false }}>{app}</RoomContext.Provider>);
    },
    activeTracks: () => tracks.size,
    queue: () => [...queue],
    send() {
      bindings.input.emit('input');
      bindings.data.emit('data');
    },
    received: () => [...received],
  };
}
