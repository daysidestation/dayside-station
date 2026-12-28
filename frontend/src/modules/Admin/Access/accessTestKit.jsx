import React, { useMemo, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RoleRoutes } from './ActionRoles.jsx';
import ActionsPage from './ActionsPage.jsx';
import AccessHome from './AccessHome.jsx';
import AccessLayout, { ToList } from './AccessLayout.jsx';
import { IndexPage } from './AccessLists.jsx';
import AccessNotFound from './AccessNotFound.jsx';
import PolicyHistory from './PolicyHistory.jsx';
import SystemPage from './SystemPage.jsx';
import PrincipalPage from './PrincipalPage.jsx';
import GroupPage, { NewGroupPage } from './GroupPage.jsx';
import WarningsPage from './WarningsPage.jsx';
import { AccessLock } from './ChangeReview.jsx';
import { useAccessLock } from './accessLock.js';
import { Shell } from './accessShell.js';
import { answer, changeAreasFixture, policyNow, previewFixture, publishFixture, screensNow } from './accessFixtures.js';

/**
 * What `useApiResource` returns for a path, from the invented household.
 * `overrides` maps a path prefix to a status or a body; a key that starts with `=` matches that path only.
 */
export function fixtureResource(overrides = {}, { reload = () => {} } = {}) {
  // One error object for one refusal, as the real read keeps it from draw to draw.
  const errors = new Map();
  const errorFor = (path, status) => {
    const key = `${status} ${path}`;
    if (!errors.has(key)) errors.set(key, Object.assign(new Error(`HTTP ${status}`), { status }));
    return errors.get(key);
  };
  // A resource retains the same answer until it is explicitly reread.
  const answers = new Map();
  return (path, options) => {
    if (!path || options?.enabled === false) return { data: null, loading: false, error: null, reload };
    const forced = (Object.entries(overrides).find(([key]) => key === '=' + path)
      ?? Object.entries(overrides).find(([prefix]) => path === prefix || path.startsWith(prefix + '/') || path.startsWith(prefix + '?')))?.[1];
    if (!answers.has(path)) answers.set(path, answer(path));
    const result = typeof forced === 'number' ? { status: forced, body: null } : forced ? { status: 200, body: forced } : answers.get(path);
    return result.status === 200 ? { data: result.body, loading: false, error: null, reload }
      : { data: null, loading: false, error: errorFor(path, result.status), reload };
  };
}

/** What the frame tells of a save and holds as the lock, for a page that a spec shows without the frame. */
function Saves({ children }) {
  const [saves, setSaves] = useState(0);
  const [fresh, setFresh] = useState(null);
  const held = useAccessLock({ here: 'here', opened: body => setFresh(body) });
  const shell = useMemo(() => ({ model: null, reloadModel() {}, nameOf: () => null, saves, saved: () => setSaves(count => count + 1), ...held, fresh }), [saves, held, fresh]);
  return <Shell.Provider value={shell}><AccessLock lock={held.lock} onRetry={held.retry} />{children}</Shell.Provider>;
}

export function inAdmin(element, { at = '/admin/access', path = '/admin/access' } = {}) {
  return <MemoryRouter initialEntries={[at]}><MantineProvider>
    <Saves><Routes><Route path={path} element={element} /><Route path="*" element={<p>elsewhere</p>} /></Routes></Saves>
  </MantineProvider></MemoryRouter>;
}

/**
 * The whole view as the Admin app mounts it: the frame, and every address under
 * `/admin/access`. `Where` shows the address reached, so a spec can read a redirect.
 */
export function inAccess(at = '/admin/access', { Router = MemoryRouter } = {}) {
  const Where = () => { const { pathname, search, hash } = useLocation(); return <output data-testid="address">{pathname}{search}{hash}</output>; };
  return <Router initialEntries={[at]}><MantineProvider>
    <Where />
    <RoleRoutes>
      <Route element={<AccessLayout />}>
        <Route path="/admin/access" element={<AccessHome />} />
        <Route path="/admin/access/people" element={<IndexPage key="person" kind="person" />} />
        <Route path="/admin/access/screens" element={<IndexPage key="screen" kind="screen" />} />
        <Route path="/admin/access/services" element={<IndexPage key="service" kind="service" />} />
        <Route path="/admin/access/actions" element={<ActionsPage />} />
        <Route path="/admin/access/roles" element={<ActionsPage />} />
        <Route path="/admin/access/roles/new" element={<ActionsPage />} />
        <Route path="/admin/access/groups" element={<ToList kind="group" />} />
        <Route path="/admin/access/groups/new" element={<NewGroupPage />} />
        <Route path="/admin/access/group/:id" element={<GroupPage />} />
        <Route path="/admin/access/permissions" element={<ActionsPage />} />
        <Route path="/admin/access/apis" element={<ActionsPage />} />
        <Route path="/admin/access/views" element={<ActionsPage />} />
        <Route path="/admin/access/warnings" element={<WarningsPage />} />
        <Route path="/admin/access/history" element={<PolicyHistory />} />
        <Route path="/admin/access/system" element={<SystemPage />} />
        <Route path="/admin/access/operation/:id" element={<ActionsPage />} />
        <Route path="/admin/access/permission/:id" element={<ActionsPage />} />
        <Route path="/admin/access/role/:id" element={<ActionsPage />} />
        <Route path="/admin/access/person/:id" element={<PrincipalPage key="person" kind="person" />} />
        <Route path="/admin/access/screen/:id" element={<PrincipalPage key="screen" kind="screen" />} />
        <Route path="/admin/access/service/:id" element={<PrincipalPage key="service" kind="service" />} />
        {['operation', 'permission', 'role'].map(kind => <Route key={kind} path={`/admin/access/${kind}`} element={<ActionsPage />} />)}
        {['person', 'screen', 'service', 'group'].map(kind => <Route key={kind} path={`/admin/access/${kind}`} element={<ToList kind={kind} />} />)}
        <Route path="/admin/access/new-role" element={<ActionsPage />} />
        <Route path="/admin/access/*" element={<AccessNotFound />} />
      </Route>
      <Route path="*" element={<p>elsewhere</p>} />
    </RoleRoutes>
  </MantineProvider></Router>;
}

export const hrefs = container => [...container.querySelectorAll('a[href]')].map(link => link.getAttribute('href'));

/**
 * Plays `preview` and `activate` for `daysideApiResponse` against the invented
 * household, and the pairing routes `screens` and `areas`. `refuse` maps a route to `[status, body]`.
 */
export function policyServer(refuse = {}) {
  const pending = new Map();
  const json = (status, body) => new Response(JSON.stringify(body), { status });
  return async (path, init) => {
    const route = path.split('/').at(-1);
    const { revision, candidate, digest } = init?.data ?? {};
    if (refuse[route]) return refuse[route][1] === null ? new Response('', { status: refuse[route][0] }) : json(...refuse[route]);
    // The pairing routes answer a status with no body when they refuse.
    if (route === 'screens') return json(200, screensNow());
    if (route === 'areas') { const [status, body] = changeAreasFixture(init?.data); return body ? json(status, body) : new Response('', { status }); }
    // The policy read once more, after a save that was not answered.
    if (route === 'access') return json(200, policyNow());
    if (route === 'preview') {
      const result = previewFixture(candidate);
      if (!result) return json(403, { status: 403 });
      pending.set(result.digest, { candidate, revision });
      return json(200, result);
    }
    const waiting = pending.get(digest);
    if (!waiting || waiting.revision !== revision) return json(409, { status: 409 });
    pending.delete(digest);
    return json(200, publishFixture(waiting.candidate));
  };
}
