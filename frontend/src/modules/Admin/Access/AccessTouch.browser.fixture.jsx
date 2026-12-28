import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom';
import '@mantine/core/styles.css';
import '../Admin.variables.scss';
import '../../../Apps/AdminApp.scss';
import AdminLayout from '../AdminLayout.jsx';
import { AppThemeProvider } from '../../../lib/ui/AppThemeProvider.jsx';
import { ADMIN_PACK } from '../adminTheme.js';
import { inAccess } from './accessTestKit.jsx';
import { actionFixture, answer, changeAreasFixture, currentModel, policyNow, previewFixture, seedGroups } from './accessFixtures.js';
import AccessLayout from './AccessLayout.jsx';
import { IndexPage } from './AccessLists.jsx';
import ActionsPage from './ActionsPage.jsx';
import { ACTIONS_PATH } from './actionMapLinks.js';
import { RoleRoutes } from './ActionRoles.jsx';
import { isActionsPath } from './accessLinks.js';

const at = new URLSearchParams(window.location.search);
const address = at.get('at');
const actions = address.startsWith(ACTIONS_PATH) || (window.mapFrame && isActionsPath(address.split('?')[0])) ? actionFixture() : null;

function longRoleTree({ model, tree, policy }) {
  const rows = Array.from({ length: 15 }, (_, i) => ({
    id: 'tags.queue.' + i, label: 'Queue ' + i, serviceId: 'tags', group: 'services', scope: 'household', roles: [], extra: 0,
  }));
  tree.permissions.push(...rows);
  tree.groups.find(group => group.id === 'services').permissions += rows.length;
  model.counts.permissions += rows.length;
  const direct = rows.map(row => row.id);
  const inherited = [{ action: 'nfc.tags.map', path: ['tutor', 'older-reader', 'reader'] }];
  Object.assign(policy.roles.find(role => role.id === 'tutor'), { direct, inherited, parents: ['older-reader'] });
  return { direct, inherited: [{ id: 'nfc.tags.map', from: 'reader' }], parents: ['older-reader'], patterns: [], selected: [] };
}

function framedActions() {
  const { entries, model, tree, read } = actions;
  const policy = policyNow();
  policy.revision = model.policyRevision;
  const detail = window.roleTree && longRoleTree({ model, tree, policy });
  policy.roleActions.push(...tree.permissions.map(row => row.id));
  if (window.roleLayout) {
    // The full roster supplies the names for both the built-in and custom links.
    tree.permissions[0].roles = [
      { id: 'owner', how: 'default', pattern: '*' },
      { id: 'admin', how: 'default', pattern: '*' },
      { id: 'tutor', how: 'direct' },
    ];
    model.index.roles = currentModel().index.roles;
    model.counts.roles = model.index.roles.length;
    model.index.roles.find(row => row.id === 'helper').screenCount = null;
    delete policy.roles.find(row => row.id === 'helper').inherited;
  }
  const operation = entries[0].operation.replace('/tags/:id', '/device/:deviceId/nfc/admin');
  const base = { ...entries[0], operation, unchecked: true };
  entries.push(
    { ...base, id: 'tags~map' },
    { ...base, id: 'tags~read', action: 'nfc.tags.read', alsoNeeds: [] },
    { ...base, id: 'tags~remove', action: 'nfc.tags.remove' },
  );
  model.counts.apis += 3;
  tree.permissions[0].extra += 1;
  tree.permissions[2].extra += 1;
  // Give removal several proof options so its rule wraps even in a wide window.
  tree.permissions[2].roles = [];
  tree.permissions[2].conditions = {
    callerKinds: ['device', 'account'], proof: ['device', 'session', 'biometric_user', 'pin'], relationship: 'device-owner',
  };
  const catalog = { permissions: tree.permissions.map(row => ({ ...row, effects: ['read'] })) };
  return path => {
    const { pathname } = new URL(path, window.location.origin);
    if (pathname === '/api/v1/admin/access') return policy;
    if (pathname === '/api/v1/admin/access/catalog') return catalog;
    if (detail && pathname === '/api/v1/admin/access/roles/tutor') return { ...read(path), ...detail };
    return read(path);
  };
}
const readActions = window.mapFrame ? framedActions() : actions?.read;
// The spec's tightest lists: people in groups, and screens that share an area, in one cell, under short names.
const { tight } = window;
if (tight) {
  seedGroups();
  changeAreasFixture({ screenId: 'tablet-b', expectedVersion: 1, areas: [{ id: 'media', act: true }, { id: 'school', act: true }] });
}
// The spec's screens that want attention: the two with the shortest names stand unpaired, and the third is paired.
const twoUnpaired = body => (!window.twoUnpaired ? body : { ...body, index: { ...body.index,
  screens: body.index.screens.map(row => ({ ...row, paired: row.id === 'panel-c', label: { 'screen-a': 'A', 'tablet-b': 'B' }[row.id] ?? row.label })) } });
const named = text => ((tight ?? []).reduce((now, [from, to]) => now.replaceAll(JSON.stringify(from), JSON.stringify(to)), text));

// The spec's reason with two roles in it: a permission that comes from the parent of a role, beside one that comes another way.
const twoRoles = body => {
  if (!window.twoRoles) return body;
  const via = { kind: 'role', id: 'tutor', from: 'parent', pattern: 'school.*' };
  const copy = structuredClone(body ?? {});
  for (const { branches = [] } of copy.services ?? []) {
    const [last, ...rest] = [...(branches[0]?.permissions ?? [])].reverse();
    if (rest.length) { branches[0].permissions = rest.reverse(); branches.push({ via, permissions: [last] }); }
  }
  for (const list of [copy.callers?.people, copy.holders?.people]) if (list?.[0]) list[0].via = via;
  return copy;
};

// Every read is answered from the invented household; nothing leaves the page.
const json = (status, body) => new Response(named(JSON.stringify(body ?? {})), { status, headers: { 'content-type': 'application/json' } });
window.fetch = async (url, { method = 'GET', body } = {}) => {
  const { pathname, search } = new URL(url, window.location.origin);
  if (readActions) return json(200, readActions(pathname + search));
  if (method === 'POST') { const made = pathname.endsWith('/preview') ? previewFixture(JSON.parse(body).candidate) : null; return json(made ? 200 : 404, made); }
  if (window.failList && pathname.endsWith('/operation-tree')) return json(503, { code: 'unavailable' });
  if (window.failGroup && pathname.endsWith('/operation-tree') && new URLSearchParams(search).get('group') === 'core') {
    return json(503, { code: 'unavailable' });
  }
  const { status, body: found } = answer(pathname + search, { model: currentModel() });
  return json(status, twoRoles(found?.index ? twoUnpaired(found) : found));
};
// Use real browser history for the Back check, including batched reads
// which can complete without displaying an intermediate loading frame.
const routes = actions ? <MemoryRouter initialEntries={[address]}><Routes>
  <Route element={<AccessLayout />}><Route path={ACTIONS_PATH} element={<ActionsPage />} /></Route>
</Routes></MemoryRouter> : inAccess(address);
const frame = <BrowserRouter><RoleRoutes>
  <Route element={<AdminLayout />}><Route element={<AccessLayout />}>
    <Route path="/admin/access/people" element={<IndexPage kind="person" />} />
    <Route path="/admin/access/*" element={<ActionsPage />} />
  </Route></Route>
</RoleRoutes></BrowserRouter>;
if (window.realHistory || window.mapFrame) window.history.replaceState(null, '', address);
const pack = window.roleLayout ? { ...ADMIN_PACK, colors: { ...ADMIN_PACK.colors, textHigh: ADMIN_PACK.status.info } } : ADMIN_PACK;
createRoot(document.getElementById('root')).render(<AppThemeProvider pack={pack} className="admin-theme" scopeId="admin-theme">
  {window.mapFrame ? <div className={['App', 'admin-app'].join(' ')}>{frame}</div> : <div style={{ background: 'var(--ds-background)', color: 'var(--ds-text-high)', fontFamily: 'var(--admin-font-body)', minHeight: '100vh' }}>
    {window.realHistory ? <BrowserRouter>{routes.props.children}</BrowserRouter> : routes}
  </div>}
</AppThemeProvider>);
