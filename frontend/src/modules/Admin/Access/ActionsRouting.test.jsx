import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, useLocation, useNavigate } from 'react-router-dom';
import { actionFixture, currentModel, policyNow } from './accessFixtures.js';
import { inAccess } from './accessTestKit.jsx';
import AccessLayout from './AccessLayout.jsx';
import { IndexPage } from './AccessLists.jsx';
import ActionsPage from './ActionsPage.jsx';
import { RoleRoutes } from './ActionRoles.jsx';
import AdminLayout from '../AdminLayout.jsx';
import { useHeldRoute } from '../../Auth/heldRoute.jsx';
import AuthGate from '../../Auth/AuthGate.jsx';
import { PublicAuthContext, SetupCheck } from '../../Auth/PublicAuthContext.jsx';
import { AccessSessionContext } from '../../Auth/useAccessSession.js';

const read = vi.hoisted(() => vi.fn());
const check = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: read, daysideApiResponse: check }));
const session = { state: 'signed-in', householdId: 'home', accountId: 'account', personId: 'person', sessionId: 'session' };
const filtered = variant => ({ openApi: { paths: { '/api/v1/tags/{id}': { post: {
  operationId: 'tags/one%2F', parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
  requestBody: { required: true, content: { 'application/json': {
    schema: { type: 'object', required: ['op'], properties: { op: { enum: [variant] } } },
  } } },
  'x-dayside-iam': { variants: { [variant]: { action: 'nfc.tags.map', access: 'protected',
    selector: { in: 'body', name: 'op', value: variant } } } },
} } } }, permissions: [] });
const catalogRead = vi.fn();
const apiDetail = '/operation/tags%2Fone%252F~wide?type=http&q=tags&at=services/nfc';
const explorerLink = () => screen.queryByRole('link', { name: /explorer/i });
const scoped = (identity = session, sessionMode = 'scoped', Router) =>
  <PublicAuthContext.Provider value={{ data: { sessionMode, householdId: identity.householdId } }}>
    <AccessSessionContext.Provider value={identity}>{inAccess(base + apiDetail, { Router })}</AccessSessionContext.Provider>
  </PublicAuthContext.Provider>;

const base = '/admin/access';
const looking = () => screen.findByRole('combobox', { name: 'Looking at' });
const search = () => screen.getByRole('searchbox', { name: /Find an action/ });
const button = name => screen.getByRole('button', { name });
const open = path => render(inAccess(base + path));

beforeEach(() => {
  const fixture = actionFixture();
  read.mockImplementation(path => {
    const result = fixture.read(path);
    if (path.includes('/permissions/')) return { ...result, operations: fixture.entries.filter(entry => entry.action === result.id) };
    return result;
  });
  vi.stubGlobal('fetch', catalogRead);
  catalogRead.mockResolvedValue(new Response(JSON.stringify(filtered('wide'))));
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  read.mockReset();
  check.mockReset();
  catalogRead.mockReset();
  sessionStorage.clear();
});

it('offers seven places and one search shortcut on the map, and full Access search elsewhere', async () => {
  open('');
  const bar = within(screen.getByRole('navigation', { name: 'Access' }));
  expect(bar.getAllByRole('link').map(link => link.textContent)).toEqual([
    'Overview', 'People', 'Screens', 'Services', 'Actions', 'Warnings', 'History',
  ]);
  expect(screen.getByRole('searchbox', { name: 'Search access' })).toBeTruthy();
  fireEvent.click(bar.getByRole('link', { name: 'Actions' }));
  await looking();
  expect(screen.getAllByRole('searchbox')).toEqual([search()]);
  fireEvent.keyDown(document.body, { key: '/' });
  expect(document.activeElement).toBe(search());
});

it('opens the single Overview count in Actions and reaches the roles through Looking at', async () => {
  const fixture = actionFixture();
  const roles = currentModel().index.roles;
  fixture.model.index.roles = roles;
  fixture.model.counts.roles = roles.length;
  const policy = policyNow({ revision: fixture.model.policyRevision });
  read.mockImplementation(path => path === 'api/v1/admin/access' ? policy : fixture.read(path));
  open('');
  const kinds = await screen.findByRole('navigation', { name: 'In this household' });
  const link = within(kinds).getByRole('link', { name: 'Actions 6' });
  expect(link.getAttribute('href')).toBe(base + '/actions');
  fireEvent.click(link);
  const picker = await looking();
  expect(picker.value).toBe('everyone');
  expect(button('All').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('heading', { name: 'Actions' }).parentElement.textContent).toContain('6 actions');
  fireEvent.change(picker, { target: { value: 'roles' } });
  const table = await screen.findByRole('table');
  expect(within(table).getByRole('link', { name: 'Helper' }).getAttribute('href')).toBe(base + '/actions?who=role%3Ahelper');
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('roles');
});

it.each([
  ['/permissions?q=tag&at=services/nfc', 'All', 'tag', /Map a tag/],
  ['/permission?q=tag', 'All', 'tag', /Map a tag/],
  ['/views?q=free&show=open&at=services/nfc', 'Pages', 'free', /Welcome/],
  ['/views?show=refused', 'Pages', '', /Closed/],
  ['/apis?show=uncovered', 'APIs', '', /self/i],
  ['/operation?type=live&q=updated', 'APIs', 'updated', /tags:updated/],
  ['/apis?type=command&q=list', 'APIs', 'list', /tags list/],
  ['/apis?type=job&q=sync', 'APIs', 'sync', /tags.sync/],
  ['/apis?type=http&q=tags&at=services/nfc', 'APIs', 'tags', /wide/],
  ['?kind=operation&channel=cli&q=list', 'APIs', 'list', /tags list/],
  ['?kind=view&q=free', 'Pages', 'free', /Welcome/],
  ['?kind=permission&q=secret', 'All', 'secret', /See a secret/],
])('opens %s with the requested mode, search and branch', async (path, mode, query, title) => {
  open(path);
  await looking();
  expect(button(mode).getAttribute('aria-pressed')).toBe('true');
  expect(search().value).toBe(query);
  expect(document.body.textContent).toMatch(title);
  expect(screen.getByRole('link', { name: 'Actions' }).getAttribute('aria-current')).toBe('page');
});

it('opens the old permission detail once and keeps its query when returning', async () => {
  open('/permission/nfc.tags.map?q=tag&at=services/nfc');
  await looking();
  expect(button(/^Map a tag/).getAttribute('aria-expanded')).toBe('true');
  expect(search().value).toBe('tag');
  fireEvent.click(screen.getByRole('button', { name: /Who has it/ }));
  await waitFor(() => expect(read.mock.calls.filter(([path]) => path.endsWith('/permissions/nfc.tags.map'))).toHaveLength(1));
});

it.each(['missing', 'small', 'wide'])('preserves slash and percent with a %s filtered variant', async variant => {
  const model = variant === 'missing' ? { openApi: { paths: {} }, permissions: [] } : filtered(variant);
  catalogRead.mockResolvedValueOnce(new Response(JSON.stringify(model)));
  render(scoped());
  await looking();
  expect(within(screen.getByRole('article')).getByText('POST')).toBeTruthy();
  expect(screen.getByRole('link', { name: /wide/ })).toHaveAttribute('aria-current', 'page');
  fireEvent.click(screen.getByRole('button', { name: /Who has it/ }));
  await waitFor(() => expect(read.mock.calls.filter(([path]) => path.includes('/operations/'))).toHaveLength(1));
  expect(read.mock.calls.filter(([path]) => path.includes('/operations/')).map(([path]) => path))
    .toEqual(['api/v1/admin/access/operations/tags%2Fone%252F~wide']);
  expect(catalogRead).toHaveBeenCalledTimes(1);
  expect(explorerLink()?.getAttribute('href')).toBe(
    variant === 'wide' ? '/admin/developer/api-explorer?operation=tags%2Fone%252F~wide' : undefined);
  fireEvent.click(screen.getByRole('link', { name: /back/i }));
  expect(search().value).toBe('tags');
  expect(button('APIs').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('link', { name: /wide/ })).toBeTruthy();
});

it('reuses the verified Explorer catalog between variants and paths and links only the exact match', async () => {
  render(scoped());
  const wide = await screen.findByRole('link', { name: /wide/ });
  const small = screen.getByRole('link', { name: /small/ });
  const standalone = screen.getByRole('link', { name: /GET \/self/ });
  const explorer = await screen.findByRole('link', { name: /explorer/i });
  const href = '/admin/developer/api-explorer?operation=tags%2Fone%252F~wide';
  expect(explorer).toHaveAttribute('href', href);
  expect(catalogRead).toHaveBeenCalledTimes(1);
  const calls = read.mock.calls.length;
  fireEvent.click(small);
  expect(small).toHaveAttribute('aria-current', 'page');
  expect(within(screen.getByRole('article')).getByText('tags~small')).toBeTruthy();
  expect(explorerLink()).toBeNull();
  expect(catalogRead).toHaveBeenCalledTimes(1);
  fireEvent.click(standalone);
  expect(standalone).toHaveAttribute('aria-current', 'page');
  expect(within(screen.getByRole('article')).getByText('tags.self')).toBeTruthy();
  expect(explorerLink()).toBeNull();
  expect(catalogRead).toHaveBeenCalledTimes(1);
  fireEvent.click(wide);
  expect(wide).toHaveAttribute('aria-current', 'page');
  expect(explorerLink()).toHaveAttribute('href', href);
  expect(catalogRead).toHaveBeenCalledTimes(1);
  expect(read.mock.calls).toHaveLength(calls);
});

it.each([401, 403])('keeps a %i Explorer refusal across methods and a revision change', async status => {
  const denied = Promise.withResolvers();
  catalogRead.mockReturnValueOnce(denied.promise);
  const { rerender } = render(scoped({ ...session, policyRevision: 1 }));
  const small = await screen.findByRole('link', { name: /small/ });
  await waitFor(() => expect(catalogRead).toHaveBeenCalledTimes(1));
  await act(async () => denied.resolve(new Response(null, { status })));
  fireEvent.click(small);
  rerender(scoped({ ...session, policyRevision: 2 }));
  expect(small).toHaveAttribute('aria-current', 'page');
  expect(explorerLink()).toBeNull();
  expect(catalogRead).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('link', { name: 'Back to the list' }));
  expect(screen.queryByRole('article')).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: /wide/ }));
  expect(explorerLink()).toBeNull();
  expect(catalogRead).toHaveBeenCalledTimes(1);
});

it('discards a pending catalog on leaving the HTTP detail, then checks again on return', async () => {
  const pending = Promise.withResolvers();
  const next = filtered('small');
  next.openApi.paths['/api/v1/tags/{id}'].post.operationId = 'tags';
  catalogRead.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json(next));
  render(scoped());
  const wide = await screen.findByRole('link', { name: /wide/ });
  await waitFor(() => expect(catalogRead).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('link', { name: 'Back to the list' }));
  expect(screen.queryByRole('article')).toBeNull();
  expect(catalogRead.mock.calls[0][1].signal.aborted).toBe(true);
  expect(catalogRead).toHaveBeenCalledTimes(1);
  fireEvent.click(wide);
  await waitFor(() => expect(catalogRead).toHaveBeenCalledTimes(2));
  await act(async () => pending.resolve(Response.json(filtered('wide'))));
  expect(explorerLink()).toBeNull();
  expect(wide).toHaveAttribute('aria-current', 'page');
  fireEvent.click(screen.getByRole('link', { name: /small/ }));
  expect(await screen.findByRole('link', { name: /explorer/i })).toHaveAttribute('href',
    '/admin/developer/api-explorer?operation=tags~small');
  expect(catalogRead).toHaveBeenCalledTimes(2);
});

it.each(['actions', 'operation/tags.page', 'operation/tags.cli', 'operation/missing'])(
  'does not fetch the Explorer catalog for %s', async path => {
    render(<PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped', householdId: session.householdId } }}>
      <AccessSessionContext.Provider value={session}>{inAccess(base + '/' + path)}</AccessSessionContext.Provider>
    </PublicAuthContext.Provider>);
    await looking();
    expect(catalogRead).not.toHaveBeenCalled();
    expect(explorerLink()).toBeNull();
  });

it('returns from a browser entry to Pages', async () => {
  open('/operation/tags.page?q=tags');
  await looking();
  fireEvent.click(screen.getByRole('link', { name: /back/i }));
  expect(button('Pages').getAttribute('aria-pressed')).toBe('true');
  expect(button(/Tags/)).toBeTruthy();
});

it.each(['signed-out', 'legacy', 'unscoped'])('does not read the catalog for %s identity', async state => {
  render(scoped({ ...session, state: state === 'signed-out' ? state : session.state,
    householdId: state === 'unscoped' ? undefined : session.householdId }, state === 'legacy' ? state : 'scoped'));
  await looking();
  expect(catalogRead).not.toHaveBeenCalled();
  expect(explorerLink()).toBeNull();
});

it.each(['personId', 'householdId', 'policyRevision'])('removes the link immediately when %s changes and rejects a late catalog', async key => {
  let finish;
  catalogRead.mockResolvedValueOnce(new Response(JSON.stringify(filtered('wide'))))
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(new Response(JSON.stringify(filtered('small'))));
  const { rerender } = render(scoped());
  await screen.findByRole('link', { name: /explorer/i });
  rerender(scoped({ ...session, [key]: key === 'policyRevision' ? 2 : 'second' }));
  expect(explorerLink()).toBeNull();
  rerender(scoped({ ...session, [key]: key === 'policyRevision' ? 3 : 'third' }));
  expect(catalogRead.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => finish(new Response(JSON.stringify(filtered('wide')))));
  expect(explorerLink()).toBeNull();
  expect(catalogRead).toHaveBeenCalledTimes(3);
});

function Back() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Browser back</button>;
}

function Journey({ children }) {
  return <MemoryRouter initialEntries={[base + '/actions?mode=apis&type=http&q=tags&who=person%3Alee&at=services%2Fnfc']}>
    <Back /><main className="ds-chrome__main">{children}</main>
  </MemoryRouter>;
}

async function backToSearch(viewer = session) {
  const { rerender } = render(scoped(session, 'scoped', Journey));
  const variant = await screen.findByRole('link', { name: /wide/ });
  variant.focus();
  fireEvent.keyDown(variant, { key: '/' });
  fireEvent.change(search(), { target: { value: 'tags/one' } });
  const result = await screen.findByRole('link', { name: /wide/ });
  result.focus();
  fireEvent.keyDown(result, { key: '/' });
  expect(search()).toHaveFocus();
  const people = () => within(screen.getByRole('navigation', { name: 'Access' })).getByRole('link', { name: 'People' });
  people().focus();
  fireEvent.click(people());
  await screen.findByRole('table');
  rerender(scoped(viewer, 'scoped', Journey));
  const pending = Promise.withResolvers();
  const original = read.getMockImplementation();
  const tree = 'api/v1/admin/access/permission-tree';
  read.mockImplementation(path => path === tree ? pending.promise : original(path));
  fireEvent.click(button('Browser back'));
  await waitFor(() => expect(read.mock.calls.filter(([path]) => path === tree)).toHaveLength(2));
  expect(screen.queryByRole('searchbox', { name: /Find an action/ })).toBeNull();
  const release = async () => {
    await act(async () => pending.resolve(original(tree)));
    await looking();
    expect(search().value).toBe('tags/one');
  };
  return release;
}

it('restores typed search focus after a delayed return from People', async () => {
  const release = await backToSearch();
  await release();
  expect(search()).toHaveFocus();
});

it('respects a deliberate focus change while the Actions search waits for its tree', async () => {
  const release = await backToSearch();
  const services = within(screen.getByRole('navigation', { name: 'Access' })).getByRole('link', { name: 'Services' });
  services.focus();
  expect(services).toHaveFocus();
  await release();
  expect(services).toHaveFocus();
});

it('leaves search and results unfocused on Back after the viewer changes', async () => {
  const release = await backToSearch({ ...session, personId: 'another' });
  await release();
  expect(search()).not.toHaveFocus();
  expect(screen.getByRole('link', { name: /wide/ })).not.toHaveFocus();
});

it('returns from Explorer with the selected address, branch, search, focus and scroll', async () => {
  catalogRead.mockImplementation(async () => new Response(JSON.stringify(filtered('wide'))));
  render(scoped(session, 'scoped', Journey));
  const variant = await screen.findByRole('link', { name: /wide/ });
  variant.focus();
  fireEvent.click(variant);
  const link = await screen.findByRole('link', { name: /explorer/i });
  const address = screen.getByTestId('address').textContent;
  const scroller = link.closest('main');
  link.focus();
  scroller.scrollTop = 170;
  fireEvent.scroll(scroller);
  fireEvent.click(link);
  expect(screen.getByTestId('address').textContent).toBe('/admin/developer/api-explorer?operation=tags%2Fone%252F~wide');
  scroller.scrollTop = 0;
  fireEvent.click(button('Browser back'));
  const returned = await screen.findByRole('link', { name: /explorer/i });
  expect(screen.getByTestId('address').textContent).toBe(address);
  expect(search().value).toBe('tags');
  expect((await looking()).value).toBe('person:lee');
  expect(document.activeElement).toBe(returned);
  expect(scroller.scrollTop).toBe(170);
  fireEvent.click(button('Browser back'));
  expect(await screen.findByRole('link', { name: /wide/ })).toHaveFocus();
});

it('discards the prior viewer’s position on returning from Explorer', async () => {
  catalogRead.mockImplementation(async () => new Response(JSON.stringify(filtered('wide'))));
  const { rerender } = render(scoped(session, 'scoped', Journey));
  fireEvent.click(await screen.findByRole('link', { name: /wide/ }));
  const link = await screen.findByRole('link', { name: /explorer/i });
  link.focus();
  const scroller = link.closest('main');
  scroller.scrollTop = 170;
  fireEvent.click(link);
  rerender(scoped({ ...session, personId: 'next' }, 'scoped', Journey));
  scroller.scrollTop = 0;
  fireEvent.click(button('Browser back'));
  expect(await screen.findByRole('link', { name: /explorer/i })).not.toHaveFocus();
  expect(scroller.scrollTop).toBe(0);
});

// The scoped gate drops the entire Admin tree while each pathname is checked.
// In a persistent frame the fallback focus can instead land on .admin-content.
function AdminJourney() {
  const route = useHeldRoute();
  const { pathname } = useLocation();
  React.useLayoutEffect(() => {
    // Model a short page until Explorer authorizes the last link. Browsers
    // clamp scrollTop to the height that is available at the time of writing.
    const main = document.querySelector('.ds-chrome__main');
    let top = 0;
    Object.defineProperty(main, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: value => { top = Math.min(value, main.querySelector('[data-focus^="explorer:"]') ? 300 : 40); },
    });
  }, [pathname]);
  return <RoleRoutes route={route}>
    <Route element={<AdminLayout />}>
      <Route element={<AccessLayout />}>
        <Route path="/admin/access/actions" element={<ActionsPage />} />
        <Route path="/admin/access/roles/new" element={<ActionsPage />} />
        <Route path="/admin/access/new-role" element={<ActionsPage />} />
        <Route path="/admin/access/role/:id" element={<ActionsPage />} />
        <Route path="/admin/access/people" element={<IndexPage kind="person" />} />
      </Route>
      <Route path="/admin/developer/api-explorer" element={<p>Explorer destination</p>} />
    </Route>
  </RoleRoutes>;
}

async function backThroughHeldFrame({ picker = false, duringCheck } = {}) {
  const page = pending => <MantineProvider><MemoryRouter initialEntries={[base + '/actions?q=tags']}><Back />
    <PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped', householdId: session.householdId }, pending, demo: true }}>
      <AccessSessionContext.Provider value={session}><AdminJourney /></AccessSessionContext.Provider>
    </PublicAuthContext.Provider>
  </MemoryRouter></MantineProvider>;
  const { rerender } = render(page(false));
  const row = await screen.findByRole('button', { name: /^Map a tag/ });
  row.focus();
  fireEvent.keyDown(row, { key: '/' });
  expect(search()).toHaveFocus();
  const bar = within(document.querySelector('.access-bar'));
  const origin = picker ? bar.getByRole('combobox', { name: 'Access page' }) : bar.getByRole('link', { name: 'People' });
  origin.focus();
  if (picker) fireEvent.change(origin, { target: { value: base + '/people' } });
  else fireEvent.click(origin);
  await screen.findByRole('table');
  expect(origin).toHaveFocus();
  const pending = Promise.withResolvers();
  const original = read.getMockImplementation();
  const tree = 'api/v1/admin/access/permission-tree';
  read.mockImplementation(path => path === tree ? pending.promise : original(path));

  fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true });
  rerender(page(true));
  fireEvent.click(button('Browser back'));
  expect(document.querySelector('.admin-content').hasAttribute('inert')).toBe(true);
  // The browser blurs a control when its ancestor becomes inert. jsdom keeps it.
  origin.blur();
  duringCheck?.();
  rerender(page(false));
  await waitFor(() => expect(read.mock.calls.filter(([path]) => path === tree)).toHaveLength(2));
  expect(screen.queryByRole('searchbox', { name: /Find an action/ })).toBeNull();
  const release = async () => {
    await act(async () => pending.resolve(original(tree)));
    await looking();
    expect(search().value).toBe('tags');
  };
  return { origin, release };
}

it.each([
  ['/roles/new', false],
  ['/new-role', false],
  ['/role/tutor?edit=1', false],
  ['/role/older-reader', true],
])('keeps a scoped role draft when filtering from %s', async (path, duplicate) => {
  const fixture = actionFixture();
  const roles = currentModel().index.roles;
  fixture.model.index.roles = roles;
  fixture.model.counts.roles = roles.length;
  const policy = policyNow({ revision: fixture.model.policyRevision, roleActions: ['nfc.tags.map'] });
  read.mockImplementation(request => {
    if (request === 'api/v1/admin/access') return policy;
    if (request === 'api/v1/admin/access/catalog') {
      return { permissions: fixture.tree.permissions.map(row => ({ ...row, effects: ['read'] })) };
    }
    return fixture.read(request);
  });
  const context = { needsSetup: false, sessionMode: 'scoped', householdId: session.householdId, demo: true };
  check.mockImplementation(async () => Response.json(context));
  catalogRead.mockImplementation(async request => {
    if (request === '/api/v1/auth/me') return Response.json({ ...session, apps: ['admin'] });
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('confirm', vi.fn(() => false));
  render(<MantineProvider><MemoryRouter initialEntries={[base + path]}>
    <SetupCheck><AuthGate app="admin"><AdminJourney /></AuthGate></SetupCheck>
  </MemoryRouter></MantineProvider>);
  const name = () => screen.findByRole('textbox', { name: 'Name' });
  if (duplicate) {
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));
    expect((await name()).value).toBe('Older reader copy');
  }
  fireEvent.change(await name(), { target: { value: 'Weekend teacher' } });
  const permission = () => screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  fireEvent.click(await permission());
  expect((await permission()).checked).toBe(true);
  fireEvent.change(search(), { target: { value: 'tag' } });
  expect((await name()).value).toBe('Weekend teacher');
  expect((await permission()).checked).toBe(true);
  expect(search().value).toBe('tag');
  expect(window.confirm).not.toHaveBeenCalled();
  if (duplicate) expect(screen.getByRole('group', { name: 'Content limits' }).textContent).toMatch(/Reader.*PG/);
});

it.each([false, true])('restores search after the held Admin frame returns focus to the Access bar (picker %s)', async picker => {
  const { origin, release } = await backThroughHeldFrame({ picker });
  expect(origin).toHaveFocus();
  await release();
  expect(search()).toHaveFocus();
});

it('leaves an intervening focus choice alone after the held Admin frame restores the Access bar', async () => {
  const { origin, release } = await backThroughHeldFrame();
  expect(origin).toHaveFocus();
  const services = within(document.querySelector('.access-bar')).getByRole('link', { name: 'Services' });
  services.focus();
  await release();
  expect(services).toHaveFocus();
});

it('respects keyboard input during the held Admin session check before search returns', async () => {
  const { release } = await backThroughHeldFrame({ duringCheck: () => fireEvent.keyDown(document.body, { key: 'Escape' }) });
  expect(document.activeElement).toBe(document.body);
  await release();
  expect(document.activeElement).toBe(document.body);
});

async function backToPendingLink({ persistent = false, change, duringCheck } = {}) {
  const pending = Promise.withResolvers();
  const context = { needsSetup: false, sessionMode: 'scoped', householdId: session.householdId, demo: true };
  let identity = session;
  let returning = false;
  check.mockImplementation(async () => Response.json(context));
  catalogRead.mockImplementation(async path => {
    if (path === '/api/v1/auth/me') {
      if (returning) duringCheck?.();
      return Response.json({ ...identity, apps: ['admin'] });
    }
    if (path === '/api/v1/admin/api-explorer/catalog') {
      return returning ? pending.promise : Response.json(filtered('wide'));
    }
    throw new Error('Unexpected request');
  });
  const at = base + '/actions?mode=apis&q=tags&who=person%3Alee&at=services%2Fnfc&operation=tags%2Fone%252F~wide';
  render(<MantineProvider><MemoryRouter initialEntries={[at]}><Back />
    {persistent ? <PublicAuthContext.Provider value={{ data: context, demo: true }}>
      <AccessSessionContext.Provider value={session}><AdminJourney /></AccessSessionContext.Provider>
    </PublicAuthContext.Provider> : <SetupCheck><AuthGate app="admin"><AdminJourney /></AuthGate></SetupCheck>}
  </MemoryRouter></MantineProvider>);
  const requestLink = () => screen.findByText('Open this request in the API Explorer', { selector: 'a' });
  const link = await requestLink();
  const original = link.closest('.ds-chrome__main');
  const frame = original.closest('.admin-layout');
  if (change === 'unscoped') check.mockResolvedValueOnce(Response.json({
    needsSetup: false, demo: true, browserAccess: { signedIn: true, apps: ['admin'] },
  }));
  link.focus();
  original.scrollTop = 170;
  fireEvent.scroll(original);
  expect(fireEvent.keyDown(link, { key: 'Enter' })).toBe(true);
  // The DOM test environment doesn't generate a link's default click.
  fireEvent.click(link, { detail: 0 });
  await screen.findByText('Explorer destination');
  expect(original.isConnected).toBe(false);
  expect(frame.isConnected).toBe(persistent);
  if (change && change !== 'unscoped') {
    identity = { ...session, [change]: 'another' };
    context.householdId = identity.householdId;
  }
  returning = true;
  fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true });
  fireEvent.click(button('Browser back'));
  const picker = await looking();
  const main = screen.getByRole('main');
  expect(main).not.toBe(original);
  expect(within(main).queryByRole('link', { name: /explorer/i })).toBeNull();
  expect(search().value).toBe('tags');
  expect(picker.value).toBe('person:lee');
  const release = async () => {
    await act(async () => pending.resolve(Response.json(filtered('wide'))));
    return requestLink();
  };
  return { main, release };
}

it.each([false, true])('restores the authorized link and unclamped position after Back (persistent Admin %s)', async persistent => {
  const { main, release } = await backToPendingLink({ persistent });
  expect(document.activeElement).toBe(persistent ? main.querySelector('.admin-content') : document.body);
  fireEvent.scroll(main);
  expect.soft(await release()).toHaveFocus();
  expect(main.scrollTop).toBe(170);
});

it.each([
  ['presses a key', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
  ['uses a pointer', () => fireEvent.pointerDown(document.body)],
  ['chooses another field', () => search().focus()],
  ['scrolls', main => { main.scrollTop = 23; fireEvent.scroll(main); }],
])('leaves focus and scroll alone if someone %s while Explorer checks the link', async (_what, interact) => {
  const { main, release } = await backToPendingLink();
  interact(main);
  const focused = document.activeElement;
  const position = main.scrollTop;
  expect(await release()).not.toHaveFocus();
  expect(document.activeElement).toBe(focused);
  expect(main.scrollTop).toBe(position);
});

it('respects keyboard input during the scoped session check after Back', async () => {
  const { main, release } = await backToPendingLink({ duringCheck: () => fireEvent.keyDown(document.body, { key: 'Escape' }) });
  expect(await release()).not.toHaveFocus();
  expect(main.scrollTop).toBe(0);
});

it.each(['householdId', 'accountId', 'personId', 'sessionId', 'unscoped'])('drops the previous position across a %s transition', async change => {
  const { main, release } = await backToPendingLink({ change });
  expect(await release()).not.toHaveFocus();
  expect(main.scrollTop).toBe(0);
});

it('never reads another household’s Explorer catalog', async () => {
  render(<PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped', householdId: 'other' } }}>
    <AccessSessionContext.Provider value={session}>{inAccess(base + apiDetail)}</AccessSessionContext.Provider>
  </PublicAuthContext.Provider>);
  await looking();
  expect(catalogRead).not.toHaveBeenCalled();
  expect(explorerLink()).toBeNull();
});

it('hides the link when the filtered method differs even with the same ID', async () => {
  const model = filtered('wide');
  const item = model.openApi.paths['/api/v1/tags/{id}'];
  item.put = item.post;
  delete item.post;
  catalogRead.mockResolvedValueOnce(new Response(JSON.stringify(model)));
  render(scoped());
  await looking();
  await waitFor(() => expect(catalogRead).toHaveBeenCalledTimes(1));
  expect(explorerLink()).toBeNull();
});

it.each(['path', 'access', 'action', 'selector', 'variant', 'stale'])(
  'keeps the Admin reference unavailable when the filtered %s differs', async field => {
    const model = filtered('wide');
    const paths = model.openApi.paths;
    const item = paths['/api/v1/tags/{id}'];
    const metadata = item.post['x-dayside-iam'].variants.wide;
    if (field === 'path') {
      paths['/api/v1/other/{id}'] = item;
      delete paths['/api/v1/tags/{id}'];
    } else if (field === 'access') metadata.access = 'public';
    else if (field === 'action') metadata.action = 'nfc.tags.read';
    else if (field === 'selector') metadata.selector.name = 'other';
    else if (field === 'variant') {
      item.post.operationId += '~wide';
      item.post['x-dayside-iam'].variants = { '': metadata };
    } else item.post.operationId = 'retired';
    catalogRead.mockResolvedValueOnce(Response.json(model));
    render(scoped());
    await looking();
    await waitFor(() => expect(catalogRead).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/no verified match/)).toBeTruthy();
    expect(explorerLink()).toBeNull();
  });

it('retries a short selector page and navigates the signed-in survey beyond the sample', async () => {
  const fixture = actionFixture();
  const rows = Array.from({ length: 103 }, (_, i) => ({ operation: 'POST /prefix/' + i, surfaceId: 'unattributed-http',
    channel: 'http', variant: '', owner: 'fixture', id: null, causes: ['undeclared', 'unboundTerminal'] }));
  rows[101] = { ...rows[101], operation: null, unresolvedRoute: 1 };
  fixture.model.unchecked = { discrepancyCount: rows.length, routes: 1, withoutRule: 0, undeclared: rows.length };
  let short = true;
  read.mockImplementation(async path => {
    if (!path.includes('survey=1')) return fixture.read(path);
    const offset = Number(path.split('offset=')[1]);
    return { total: rows.length, offset, discrepancies: short && offset ? [] : rows.slice(offset, offset + 100) };
  });
  render(<PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped', householdId: session.householdId } }}>
    <AccessSessionContext.Provider value={session}>{inAccess(base + '/actions')}</AccessSessionContext.Provider>
  </PublicAuthContext.Provider>);
  await looking();
  fireEvent.click(button(/Review domains/));
  const panel = () => within(document.querySelector('.access-catalog-review'));
  await screen.findByText(/Partial review/);
  short = false;
  fireEvent.click(panel().getByRole('button', { name: /retry|try again/i }));
  await screen.findByRole('button', { name: /^Discrepancies \(10[3-9]/ });
  fireEvent.click(button(/^Discrepancies/));
  fireEvent.click(panel().getByRole('button', { name: 'Next' }));
  expect(panel().getByText(/Unresolved route 1/)).toBeTruthy();
  const last = panel().getByText('POST /prefix/102').closest('article');
  expect(last.textContent).toContain('Unbound terminal');
  expect(last.textContent).toContain('fixture');
  expect(last.dataset.variant).toBeUndefined();
});
