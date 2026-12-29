// @vitest-environment dayside-dom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { registeredRoutes, registeredStationRoutes } from '../../../frontend/src/composition/generated/Routes.jsx';
import { SchoolDeepLinkRedirect } from '../../../frontend/src/routeRedirects.jsx';
import AppContainer from '../../../frontend/src/modules/AppContainer/AppContainer.jsx';
import School from '../../../__app_modules/learning/school/browser/kiosk.mjs';
import { StationApp, useStation } from '../../../__capabilities/screen-host/browser/station.mjs';

const fixture = vi.hoisted(() => ({ owners: new Set() }));
vi.mock('../../../__capabilities/screen-host/browser/station/input.js', () => ({
  attachStationInput(root) {
    fixture.owners.add(root);
    return { ready: Promise.resolve(), destroy: () => fixture.owners.delete(root) };
  },
}));
vi.mock('../../../frontend/src/lib/api.mjs', async original => ({
  ...await original(), DaysideAPI: vi.fn(async () => ({})),
}));
vi.mock('../../../frontend/src/hooks/useShutdownLock.js', async original => ({
  ...await original(), useShutdownLock: () => ({ locked: true }),
}));
vi.mock('../../../__app_modules/learning/school/browser/kiosk/CooldownNotice.jsx', () => ({
  ShutdownScreen: ({ target }) => {
    fixture.station = useStation();
    const { pathname, search } = useLocation();
    return <span data-testid="learner">{target} {pathname}{search}</span>;
  },
}));

vi.mock('../../../frontend/src/modules/Auth/AuthGate.jsx', () => ({ default: ({ children }) => children }));
vi.mock('../../../__capabilities/screen-host/browser/publishers.mjs', () => ({ RouteActivity: ({ children }) => children }));
vi.mock('../../../frontend/src/lib/logging/singleton.js', async original => ({
  ...await original(), getChildLogger: () => ({ info: vi.fn() }),
}));

afterEach(cleanup);
async function renderStationRoute(path) {
  const view = render(<MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      {registeredRoutes({ InstructApp: () => <span data-testid="teacher" />, StationEntry: () => <span data-testid="launcher" /> })}
      {registeredStationRoutes({
        SchoolDeepLinkRedirect,
        ScreenRoute: () => <StationApp config={{ kind: 'screen', input: { type: 'touch' } }}>
          <School surfaceId="synthetic" mode="locked" />
        </StationApp>,
      })}
      <Route path="/app/school/*" element={<AppContainer standalone open="school" clear={vi.fn()} />} />
    </Routes>
  </MemoryRouter>);
  const page = await view.findByTestId(path === '/' ? 'launcher' : path === '/school/teacher' ? 'teacher' : 'learner');
  return { ...view, page, owners: () => fixture.owners.size };
}

it.each([['/school',1],['/app/school',1],['/school/teacher',0],['/',0]])('scopes input on %s', async (path,count) => {
  const h = await renderStationRoute(path);
  expect(h.owners()).toBe(count);
  h.unmount();
  expect(h.owners()).toBe(0);
});

it('keeps the learner link and denies power in a browser trial', async () => {
  const h = await renderStationRoute('/school/library/sample?preview=example');
  expect(h.page.textContent).toContain('/app/school/library/sample?preview=example');
  expect(await fixture.station.controls.power('off')).toBe('denied');
});

it('inherits one screen owner and preserves the layout surface', async () => {
  const h = await renderStationRoute('/screen/synthetic');
  expect(h.page.textContent).toContain('school:synthetic');
  expect(h.owners()).toBe(1);
  expect(h.page.closest('[data-station]').dataset.station).toBe('screen');
  expect(fixture.station).toBeTruthy();
});
