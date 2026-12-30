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
import { actionFixture, answer, changeAreasFixture, currentModel, entity, permissionTreeFixture, policyNow, previewFixture, seedFinanceRoles, seedGroups } from './accessFixtures.js';
import AccessLayout from './AccessLayout.jsx';
import { IndexPage } from './AccessLists.jsx';
import ActionsPage from './ActionsPage.jsx';
import { ACTIONS_PATH } from './actionMapLinks.js';
import { RoleRoutes } from './ActionRoles.jsx';
import { isActionsPath } from './accessLinks.js';

const at = new URLSearchParams(window.location.search);
const address = at.get('at');
const catalog = window.mapFrame && window.fullCatalog;
const actions = !catalog && (address.startsWith(ACTIONS_PATH) || (window.mapFrame && isActionsPath(address.split('?')[0]))) ? actionFixture() : null;

function longRoleTree({ model, tree, policy }) {
  const services = window.wideRoleTree && [
    'calendar', 'contacts', 'documents', 'downloads', 'household', 'inventory', 'messages', 'notifications',
    'playlists', 'recordings', 'reminders', 'schedules', 'subscriptions', 'transcripts', 'weather',
  ];
  const rows = Array.from({ length: 15 }, (_, i) => ({
    id: services ? services[i] + '.read' : 'tags.queue.' + i, label: 'Queue ' + i,
    serviceId: services ? services[i] : 'tags', group: 'services', scope: 'household', roles: [], extra: 0,
    conditions: { callerKinds: ['account'] },
  }));
  tree.permissions.push(...rows);
  tree.groups.find(group => group.id === 'services').permissions += rows.length;
  model.counts.permissions += rows.length;
  const direct = rows.map(row => row.id);
  const inherited = [{ action: 'nfc.tags.map', path: ['tutor', 'older-reader', 'reader'] }];
  const tutor = policy.roles.find(role => role.id === 'tutor');
  Object.assign(tutor, { direct, inherited, parents: ['older-reader'] });
  if (services) Object.assign(tutor.definition, { direct, parents: tutor.parents });
  return { direct, inherited: [{ id: 'nfc.tags.map', from: 'reader' }], parents: ['older-reader'], patterns: [], selected: [] };
}

function framedActions() {
  const { entries, model, tree, read } = actions;
  const policy = policyNow();
  policy.revision = model.policyRevision;
  const detail = (window.roleTree || window.wideRoleTree) && longRoleTree({ model, tree, policy });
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
// Use the larger invented household for the earlier browser journeys. Its
// operation tree and individual records already share IDs and callers.
function fullCatalog() {
  const tree = permissionTreeFixture({ browserLabels: true });
  for (const row of tree.permissions) {
    const data = entity('permissions', row.id);
    row.roles = data.roles;
    if (pair && row.id === 'finance.reports.read') {
      const pattern = parent === 'member' ? {} : { pattern: 'finance.*' };
      const rest = row.roles.filter(item => item.id !== role && item.id !== parent);
      row.roles = [...rest, { id: parent, how: 'default', ...pattern }, { id: role, how: 'inherited', from: parent, ...pattern }];
    }
    row.extra = 0;
    row.limited = 0;
    row.exceptions = { allow: 0, deny: 0 };
  }
  return tree;
}

// The spec's tightest lists: people in groups, and screens that share an area, in one cell, under short names.
const pair = catalog && window.twoRoles;
const names = new Map(pair ? window.tight || [] : []);
const role = names.get('tutor') ?? 'tutor';
const parent = names.get('parent') ?? 'parent';
if (pair) seedFinanceRoles(role, parent);
const { tight } = pair ? {} : window;
if (tight) {
  seedGroups();
  changeAreasFixture({ screenId: 'tablet-b', expectedVersion: 1, areas: [{ id: 'media', act: true }, { id: 'school', act: true }] });
}
// The spec's screens that want attention: the two with the shortest names stand unpaired, and the third is paired.
const tree = catalog && fullCatalog();
const readActions = actions && window.mapFrame ? framedActions() : actions?.read;
const twoUnpaired = body => (!window.twoUnpaired ? body : { ...body, index: { ...body.index,
  screens: body.index.screens.map(row => ({ ...row, paired: row.id === 'panel-c', label: { 'screen-a': 'A', 'tablet-b': 'B' }[row.id] ?? row.label })) } });
const named = text => ((tight ?? []).reduce((now, [from, to]) => now.replaceAll(JSON.stringify(from), JSON.stringify(to)), text));

// The spec's reason with two roles in it: a permission that comes from the parent of a role, beside one that comes another way.
const twoRoles = body => {
  if (!window.twoRoles) return body;
  if (pair) {
    if (body?.id !== 'finance.reports.read' || !body.holders) return body;
    const person = role === 'admin' ? 'adult-two' : 'adult-one';
    const holder = body.holders.people.find(item => item.id === person);
    holder.via = { kind: 'role', id: role, from: parent, ...(parent === 'member' ? {} : { pattern: 'finance.*' }) };
    return { ...body, roles: tree.permissions.find(item => item.id === body.id).roles };
  }
  const via = { kind: 'role', id: 'tutor', from: 'parent', pattern: 'school.*' };
  const copy = structuredClone(body ?? {});
  for (const { branches = [] } of copy.services ?? []) {
    const [last, ...rest] = [...(branches[0]?.permissions ?? [])].reverse();
    if (rest.length) { branches[0].permissions = rest.reverse(); branches.push({ via, permissions: [last] }); }
  }
  for (const list of [copy.callers?.people, copy.holders?.people]) if (list?.[0]) list[0].via = via;
  return copy;
};

window.initialFailure = window.failGroup ? 'failGroup' : window.failList ? 'failList' : null;
window.apiAttempts = 0;

// Every read is answered from the invented household; nothing leaves the page.
const json = (status, body) => new Response(named(JSON.stringify(body ?? {})), { status, headers: { 'content-type': 'application/json' } });
window.fetch = async (url, { method = 'GET', body } = {}) => {
  const { pathname, search } = new URL(url, window.location.origin);
  if (window.readReview) {
    const response = await window.readReview(pathname + search);
    if (response) return json(response.status, response.body);
  }
  if (readActions) return json(200, readActions(pathname + search));
  if (tree && pathname.endsWith('/permission-tree')) return json(200, tree);
  if (method === 'POST') { const made = pathname.endsWith('/preview') ? previewFixture(JSON.parse(body).candidate) : null; return json(made ? 200 : 404, made); }
  if (pathname.endsWith('/operation-tree')) {
    const params = new URLSearchParams(search);
    const outline = params.get('channel') === 'http' && !params.has('rows');
    const core = params.get('channel') === 'http' && params.get('rows') === '1' && params.get('group') === 'core';
    if (outline && window.initialFailure === 'failList' || core && window.initialFailure === 'failGroup') {
      window.apiAttempts += 1;
      if (window[window.initialFailure]) return json(503, { code: 'unavailable' });
    }
  }
  const { status, body: found } = answer(pathname + search, { model: currentModel() });
  if (window.responseCounts && found?.notJudged) {
    return json(status, { ...found, notJudged: { ...found.notJudged, gaps: [], alreadyRefused: 140,
      alreadyRefusedRoutes: [{ id: 'status.ping', method: 'GET', path: '/api/v1/ping', count: 140 }],
      alreadyRefusedByStatus: { http401: 0, http403: 18, http409: 110, other4xx: 10, http5xx: 2 } } });
  }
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
    {['actions', 'roles', 'roles/new', 'new-role', 'permissions', 'apis', 'views',
      'role', 'permission', 'operation', 'role/:id', 'permission/:id', 'operation/:id'].map(path =>
      <Route key={path} path={'/admin/access/' + path} element={<ActionsPage />} />)}
  </Route></Route>
</RoleRoutes></BrowserRouter>;
if (window.realHistory && catalog) sessionStorage.setItem('access.actions.group', 'core');
if (window.realHistory || window.mapFrame) window.history.replaceState(null, '', address);
const pack = window.roleLayout ? { ...ADMIN_PACK, colors: { ...ADMIN_PACK.colors, textHigh: ADMIN_PACK.status.info } } : ADMIN_PACK;
createRoot(document.getElementById('root')).render(<AppThemeProvider pack={pack} className="admin-theme" scopeId="admin-theme">
  {window.mapFrame ? <div className={['App', 'admin-app'].join(' ')}>{frame}</div> : <div style={{ background: 'var(--ds-background)', color: 'var(--ds-text-high)', fontFamily: 'var(--admin-font-body)', minHeight: '100vh' }}>
    {window.realHistory ? <BrowserRouter>{routes.props.children}</BrowserRouter> : routes}
  </div>}
</AppThemeProvider>);
