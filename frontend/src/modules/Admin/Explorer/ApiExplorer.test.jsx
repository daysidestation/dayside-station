import React from 'react';
import { afterEach, expect, it, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Link, useNavigate, useLocation } from 'react-router-dom';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { AccessSessionContext } from '../../Auth/useAccessSession.js';
import ApiExplorer from './ApiExplorer.jsx';
import { resolveDocsTarget } from './docsHandoff.mjs';

const entry = {
  operationId: 'fixture.update', summary: 'Update fixture', tags: ['fixture'],
  requestBody: { required: true, content: { 'application/json': {
    schema: { type: 'object', required: ['count'], properties: { count: { type: 'integer' } } }, example: { count: 1 },
  } } },
  responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object' } } } } },
  'x-dayside-iam': { variants: { '': { action: 'fixture.update', serviceId: 'fixture', effects: ['write'], resourceType: 'app' } } },
};
const catalog = { openApi: { paths: { '/api/v1/fixture': { post: entry } } }, permissions: [
  { id: 'fixture.update' }, { id: 'explorer.simulate' }, { id: 'explorer.assume' },
] };
const identity = { state: 'signed-in', householdId: 'home', accountId: 'account', personId: 'person', sessionId: 'session' };
const ui = (session = identity) => <MantineProvider><PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped', householdId: session.householdId } }}>
  <AccessSessionContext.Provider value={session}><ApiExplorer /></AccessSessionContext.Provider>
</PublicAuthContext.Provider></MantineProvider>;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'req-1' } });
function install(model = catalog) {
  const send = vi.fn(async () => json({ updated: true }));
  const simulate = vi.fn(async () => json({ effect: 'deny', reason: 'forbidden', conditional: true, sources: ['grant-1'] }));
  const fetcher = vi.fn((url, options) => {
    if (url.endsWith('/api-explorer/catalog')) return Promise.resolve(json(model));
    if (url.endsWith('/api-explorer/explain')) return simulate(url, options);
    return send(url, options);
  });
  vi.stubGlobal('fetch', fetcher);
  return { send, simulate, fetcher };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

it('shows the checked router in Simulation while the requested record still needs verification', async () => {
  const model = structuredClone(catalog);
  model.openApi.paths['/api/v1/fixture/{id}'] = { get: {
    operationId: 'fixture.read', summary: 'Read fixture', parameters: [{ name: 'id', in: 'path', required: true }],
    'x-dayside-iam': { variants: { '': { action: 'fixture.read', resourceType: 'router' } } },
  } };
  const { send, simulate } = install(model);
  const result = { effect: 'deny', reason: 'forbidden', conditional: true, unmetConditions: ['verified_resource'],
    resource: { type: 'router', id: 'fixture-service' } };
  simulate.mockResolvedValueOnce(json(result)).mockResolvedValueOnce(json({ ...result, effect: 'allow', reason: 'granted' }));
  render(ui());
  fireEvent.click(await screen.findByRole('button', { name: /Read fixture/ }));
  fireEvent.change(screen.getByLabelText(/id.*path/i), { target: { value: 'selected-record' } });
  const role = screen.getByLabelText(/Simulated role/);
  fireEvent.change(role, { target: { value: '  ' } });
  const simulateButton = screen.getByRole('button', { name: 'Simulate access' });
  fireEvent.click(simulateButton);
  await screen.findByText('Conditional · deny');
  const panel = screen.getByRole('heading', { name: 'Simulation' }).parentElement;
  expect(panel).toHaveTextContent('fixture.read');
  expect(panel).toHaveTextContent('router');
  expect(panel).toHaveTextContent('fixture-service');
  expect(panel).toHaveTextContent(/dispatch/i);
  expect(panel).not.toHaveTextContent('selected-record');
  expect(JSON.parse(simulate.mock.calls[0][1].body)).toEqual({
    operationId: 'fixture.read', variant: '', params: { id: 'selected-record' },
  });
  fireEvent.change(role, { target: { value: ' member ' } });
  expect(panel).not.toHaveTextContent('fixture-service');
  fireEvent.click(simulateButton);
  await screen.findByText('Conditional · allow');
  expect(panel).toHaveTextContent('fixture-service');
  expect(JSON.parse(simulate.mock.calls[1][1].body).roleId).toBe('member');
  expect(send).not.toHaveBeenCalled();
});

it('requires confirmation for the exact mutation', async () => {
  const { send: sendAfterEdit, simulate } = install();
  render(ui());
  fireEvent.click(await screen.findByRole('button', { name: /Update fixture/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Load example' }));
  fireEvent.click(screen.getByRole('button', { name: 'Simulate access' }));
  await screen.findByText('grant-1');
  expect(simulate).toHaveBeenCalledTimes(1);
  expect(JSON.parse(simulate.mock.calls[0][1].body)).not.toHaveProperty('roleId');
  expect(sendAfterEdit).not.toHaveBeenCalled();
  expect(screen.getByText('Simulation')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.change(screen.getByRole('textbox', { name: 'JSON body' }), { target: { value: '{"count":2}' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  expect(sendAfterEdit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await screen.findByText('Request ID: req-1');
  expect(sendAfterEdit).toHaveBeenCalledTimes(1);
  expect(JSON.parse(sendAfterEdit.mock.calls[0][1].body)).toEqual({ count: 2 });
  expect(screen.getByText('Request ID: req-1')).toBeVisible();
});

it('shows empty catalog and separately refuses denied gate', async () => {
  const { fetcher } = install({ openApi: { paths: {} }, permissions: [] });
  const { unmount } = render(ui());
  expect(await screen.findByText('No operations available.')).toBeVisible();
  unmount();
  fetcher.mockResolvedValue(json({}, 403));
  render(ui());
  expect(await screen.findByRole('alert')).toHaveTextContent('API Explorer access denied');
  expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
});

it('keeps default-off installs unavailable and does not fetch in a legacy session', async () => {
  const { fetcher } = install();
  fetcher.mockResolvedValue(json({}, 404));
  const { unmount } = render(ui());
  expect(await screen.findByText('The Explorer is unavailable on this installation.')).toBeVisible();
  unmount();
  fetcher.mockClear();
  render(<MantineProvider><PublicAuthContext.Provider value={{ data: { sessionMode: 'legacy' } }}>
    <ApiExplorer />
  </PublicAuthContext.Provider></MantineProvider>);
  expect(screen.queryByText(/turned off/)).toBeNull();
  expect(screen.getByRole('link', { name: 'Browse the APIs in Access' })).toHaveAttribute('href', '/admin/access?kind=operation');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

it('clears credentials and cancels pending execution on identity change', async () => {
  const { send } = install();
  let finish;
  send.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { rerender } = render(ui());
  fireEvent.click(await screen.findByRole('button', { name: /Update fixture/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Load example' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  const signal = send.mock.calls[0][1].signal;
  rerender(ui({ ...identity, sessionId: 'replacement' }));
  expect(signal.aborted).toBe(true);
  await act(async () => finish(json({ stale: true })));
  expect(screen.queryByText('Request ID: req-1')).toBeNull();
});

it('validates referenced request schemas, and reports response status and media mismatches', async () => {
  const model = structuredClone(catalog);
  model.openApi.components = { schemas: { Input: entry.requestBody.content['application/json'].schema } };
  model.openApi.paths['/api/v1/fixture'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/Input' };
  const { send } = install(model);
  send.mockResolvedValueOnce(new Response('unexpected', { status: 200, headers: { 'Content-Type': 'text/plain' } }))
    .mockResolvedValueOnce(json({}, 201)).mockResolvedValueOnce(json([]));
  render(ui());
  const operation = await screen.findByRole('button', { name: /Update fixture/ });
  operation.focus();
  expect(document.activeElement).toBe(operation);
  // The native button supplies keyboard activation through its click event.
  fireEvent.click(operation, { detail: 0 });
  fireEvent.change(screen.getByRole('textbox', { name: 'JSON body' }), { target: { value: '{"count":"bad"}' } });
  expect(screen.getByText('JSON body does not match its schema.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Load example' }), { detail: 0 });
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  expect(await screen.findByText('Response media type is not declared.')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  expect(await screen.findByText('Response status is not declared.')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  expect(await screen.findByText('Response body does not match its schema.')).toBeVisible();
});

it('uses a distinct assumption control and exits without retaining a handle', async () => {
  const { fetcher, send } = install();
  fetcher.mockImplementation((url, options) => {
    if (url.endsWith('/catalog')) return Promise.resolve(json(catalog));
    if (url.endsWith('/assumption')) return Promise.resolve(json(options.method === 'POST' ? { opaqueHandle: 'fixture-handle' } : {}));
    return send(url, options);
  });
  render(ui());
  fireEvent.click(await screen.findByRole('button', { name: /Update fixture/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Load example' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Assumed role ID' }), { target: { value: 'reader' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Reason for assumption' }), { target: { value: 'synthetic exercise' } });
  fireEvent.click(screen.getByRole('button', { name: 'Request assumption' }));
  await screen.findByRole('button', { name: 'Exit assumption' });
  expect(screen.queryByText('fixture-handle')).toBeNull();
  const issue = fetcher.mock.calls.find(([url]) => url.endsWith('/assumption'))[1];
  expect(issue.credentials).toBe('same-origin');
  expect(issue.headers).not.toHaveProperty('Authorization');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await screen.findByText('Request ID: req-1');
  expect(send.mock.calls[0][1].headers['X-Explorer-Assumption']).toBe('fixture-handle');
  fireEvent.click(screen.getByRole('button', { name: 'Exit assumption' }));
  await screen.findByRole('button', { name: 'Request assumption' });
  expect(fetcher.mock.calls.find(([, options]) => options.method === 'DELETE')[1].headers['X-Explorer-Assumption']).toBe('fixture-handle');
  await waitFor(() => expect(screen.getByText('Effective caller: account')).toBeVisible());
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
});

it('browses permissions by keyboard and binds confirmation to token edits', async () => {
  const { send } = install();
  render(ui());
  const browse = await screen.findByLabelText('Browse by', { selector: 'input' });
  browse.focus();
  fireEvent.keyDown(browse, { key: 'ArrowDown', code: 'ArrowDown' });
  fireEvent.keyDown(browse, { key: 'ArrowDown', code: 'ArrowDown' });
  fireEvent.keyDown(browse, { key: 'Enter', code: 'Enter' });
  expect(browse).toHaveValue('Permission');
  fireEvent.click(screen.getByRole('button', { name: /Update fixture/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Load example' }));
  const auth = screen.getByLabelText('Authentication', { selector: 'input' });
  fireEvent.click(auth);
  fireEvent.click(await screen.findByRole('option', { name: 'Memory-only bearer token' }));
  const token = screen.getByLabelText('Bearer token');
  fireEvent.change(token, { target: { value: 'fixture-token' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.change(token, { target: { value: 'replacement-token' } });
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await screen.findByText('Request ID: req-1');
  expect(send.mock.calls[0][1]).toMatchObject({ credentials: 'omit', headers: { Authorization: 'Bearer replacement-token' } });
});

it.each(['denied', 'reduced'])('rechecks a returning identity before exposing a %s catalog', async outcome => {
  const { fetcher, send } = install();
  let finishIntermediate;
  let finishRefresh;
  fetcher.mockResolvedValueOnce(json(catalog));
  if (outcome === 'reduced') fetcher.mockReturnValueOnce(new Promise(resolve => { finishIntermediate = resolve; }));
  fetcher.mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve; }));
  const { rerender } = render(ui());
  fireEvent.click(await screen.findByRole('button', { name: /Update fixture/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Load example' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled();

  rerender(ui(outcome === 'denied' ? { ...identity, state: 'loading' } : { ...identity, sessionId: 'intermediate' }));
  expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
  rerender(ui(identity));
  expect(screen.queryByRole('button', { name: /Update fixture/ })).toBeNull();
  expect(screen.getByText('Loading authorized operations…')).toBeVisible();
  if (finishIntermediate) {
    expect(fetcher.mock.calls[1][1].signal.aborted).toBe(true);
    await act(async () => finishIntermediate(json(catalog)));
    expect(screen.queryByRole('button', { name: /Update fixture/ })).toBeNull();
  }
  await act(async () => finishRefresh(outcome === 'denied'
    ? json({}, 403) : json({ openApi: { paths: {} }, permissions: [] })));
  expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Update fixture/ })).toBeNull();
  if (outcome === 'denied') expect(screen.getByRole('alert')).toHaveTextContent('API Explorer access denied');
  else expect(screen.getByText('No operations available.')).toBeVisible();
  expect(send).not.toHaveBeenCalled();
});

const householdPath = '/api/v1/admin/household/nfc';
const samples = {
  read: { value: { op: 'read' } },
  map: { summary: 'Give a tag something to play', value: { op: 'map', uid: '04cc', revision: 'sample-revision', contentId: 'sample:1' } },
  remove: { summary: 'Forget a tag', value: { op: 'remove', uid: '04cc', revision: 'sample-revision' } },
};
function household(examples = samples) {
  const model = structuredClone(catalog);
  const variants = Object.fromEntries(Object.keys(samples).map(op => [op, {
    action: 'nfc.household.' + op, selector: { in: 'body', name: 'op', value: op },
    ...(op !== 'read' && { additionalActions: ['nfc.household.read'] }),
  }]));
  model.openApi.paths[householdPath] = { post: {
    ...entry, operationId: 'nfc.household', summary: 'Household tags',
    requestBody: { required: true, content: { 'application/json': {
      schema: { type: 'object', required: ['op'], properties: { op: { enum: ['read', 'map', 'remove'] } } }, examples,
    } } },
    'x-dayside-iam': { variants },
  } };
  return model;
}
const body = () => JSON.parse(screen.getByRole('textbox', { name: 'JSON body' }).value);
const load = () => fireEvent.click(screen.getByRole('button', { name: 'Load example' }));
const navigate = id => window.history.replaceState(null, '', '/admin/developer/api-explorer?operation=' + encodeURIComponent(id));

it.each(['map', 'remove'])('loads only the selected household %s fields and safety instructions', async op => {
  const { send } = install(household());
  navigate('nfc.household~' + op);
  render(ui());
  await screen.findByRole('button', { name: new RegExp('Household tags .*' + op), pressed: true });
  load();
  expect(body()).toEqual(samples[op].value);
  expect(screen.getByText(samples[op].summary)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ['only a conflicting sample', { read: samples.read }, { op: 'map' }],
  ['no sample', {}, { op: 'map' }],
  ['a shared default', { shared: { value: { uid: 'shared' } } }, { op: 'map', uid: 'shared' }],
  ['a missing reference', { shared: { $ref: '#/components/examples/missing' } }, { op: 'map' }],
])('selects map with %s', async (_, examples, expected) => {
  const { send } = install(household(examples));
  navigate('nfc.household~map');
  render(ui());
  await screen.findByRole('button', { name: 'Load example' });
  load();
  expect(body()).toEqual(expected);
  expect(send).not.toHaveBeenCalled();
});

it('loads referenced samples by value and keeps the selected instruction', async () => {
  const model = household({ read: samples.read, selected: { $ref: '#/components/examples/map' } });
  model.openApi.components = { examples: { map: samples.map }, requestBodies: {
    Tag: model.openApi.paths[householdPath].post.requestBody,
  } };
  model.openApi.paths[householdPath].post.requestBody = { $ref: '#/components/requestBodies/Tag' };
  install(model);
  navigate('nfc.household~map');
  render(ui());
  await screen.findByRole('button', { name: 'Load example' });
  load();
  expect(body()).toEqual(samples.map.value);
  expect(screen.getByText(samples.map.summary)).toBeVisible();
});

it.each(['nfc.household~map', 'removed/route%2F'])('offers a generic unavailable notice for %s with no outgoing action', async id => {
  const model = household({ read: samples.read });
  const metadata = model.openApi.paths[householdPath].post['x-dayside-iam'];
  metadata.variants = { read: metadata.variants.read };
  const { send, simulate } = install(model);
  navigate(id);
  render(ui());
  expect(await screen.findByText('This operation is unavailable.')).toBeVisible();
  expect(screen.queryByRole('button', { pressed: true })).toBeNull();
  expect(screen.queryByRole('button', { name: /Send request|Simulate access|Request assumption/ })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'JSON body' })).toBeNull();
  expect(document.body.textContent).not.toContain(id);
  expect(send).not.toHaveBeenCalled();
  expect(simulate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Update fixture/ }));
  expect(screen.getByRole('textbox', { name: 'JSON body' })).toBeVisible();
});

it('keeps a literal tilde and reserved characters in a whole ID and rejects composed collisions', async () => {
  const model = household();
  const id = 'fixture~one/%2F?x=one&y#two';
  model.openApi.paths['/api/v1/fixture'].post.operationId = id;
  model.openApi.paths['/api/v1/collision'] = { post: { ...entry, operationId: 'nfc.household~map' } };
  install(model);
  navigate(id);
  const { rerender } = render(ui());
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  load();
  navigate('nfc.household~map');
  rerender(ui());
  expect(await screen.findByText('This operation is unavailable.')).toBeVisible();
  expect(screen.queryByRole('textbox', { name: 'JSON body' })).toBeNull();
  expect(screen.queryByRole('button', { pressed: true })).toBeNull();
});

it('selects an optional empty path only by its own ID and simulates its registered operation', async () => {
  const model = structuredClone(catalog);
  const metadata = entry['x-dayside-iam'];
  model.openApi.paths['/api/v1/optional/{id}'] = { get: {
    operationId: 'optional', parameters: [{ name: 'id', in: 'path', required: true }], 'x-dayside-iam': metadata,
  } };
  model.openApi.paths['/api/v1/optional'] = { get: {
    operationId: 'optional.empty', 'x-dayside-iam': { ...metadata, registeredOperationId: 'optional' },
  } };
  const { simulate, send } = install(model);
  navigate('optional.empty');
  render(ui());
  await screen.findByRole('button', { name: /optional.empty/, pressed: true });
  expect(screen.queryByRole('textbox', { name: 'id (path)' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Simulate access' }));
  await screen.findByText('grant-1');
  expect(JSON.parse(simulate.mock.calls[0][1].body)).toMatchObject({ operationId: 'optional', variant: '', params: {} });
  expect(send).not.toHaveBeenCalled();
});

it.each([401, 403, 503])('waits for deliberate Retry after an HTTP %i catalog failure', async status => {
  const { fetcher } = install();
  fetcher.mockResolvedValueOnce(json({}, status));
  navigate('fixture.update');
  render(ui());
  await screen.findByRole('alert');
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('This operation is unavailable.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  ['x-dayside-any-method', '/healthz', 'platform.health.root'],
  ['x-dayside-any-method', '/api/v1/health/live', 'platform.health.live'],
  ['get', '/api/v1/{*splat}', 'fixture.wildcard'],
  ['post', '/api/v1/file', 'fixture.file'],
])('makes %s %s documentation only and removes old controls', async (method, path, operationId) => {
  const model = structuredClone(catalog);
  model.openApi.paths[path] = { [method]: {
    operationId, summary: 'Documented mount',
    'x-dayside-iam': { variants: { '': { access: 'public', action: null } } },
    ...(method === 'post' && { requestBody: { content: { 'multipart/form-data': {} } } }),
  } };
  const { fetcher } = install(model);
  render(ui());
  fireEvent.click(await screen.findByRole('button', { name: /Update fixture/ }));
  load();
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.click(screen.getByRole('button', { name: /Documented mount/ }));
  expect(screen.getByText(/Documentation only/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Send request|Simulate access|assumption|Copy redacted cURL|Load example/ })).toBeNull();
  expect(screen.queryByLabelText('Authentication')).toBeNull();
  expect(screen.queryByLabelText('JSON body')).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('separates a tap from its optional lookup and clears results on a role change', async () => {
  const model = structuredClone(catalog);
  model.openApi.paths['/api/v1/device/{deviceId}/nfc/taps'] = { post: {
    operationId: 'nfc.taps', parameters: [{ name: 'deviceId', in: 'path', required: true }],
    'x-dayside-iam': { variants: { '': { action: 'nfc.taps.submit', additionalActions: ['nfc.tags.read'],
      additionalActionConditions: { 'nfc.tags.read': 'tag_lookup' } } } },
  } };
  const { simulate } = install(model);
  const primary = { effect: 'allow', mode: 'simulation', policyRevision: 4, reason: 'granted', sources: ['primary-grant'], resource: { type: 'router', id: 'tap-service' } };
  const lookup = { action: 'nfc.tags.read', effect: 'deny', reason: 'explicit_denial', sources: ['lookup-grant'], resource: { type: 'app', id: 'admin' } };
  simulate.mockResolvedValueOnce(json({ ...primary, additionalPermissions: { unresolved: false, decisions: [lookup] } }))
    .mockResolvedValueOnce(json({ ...primary, additionalPermissions: { unresolved: false, decisions: [{ ...lookup, effect: 'allow', reason: 'granted' }] } }));
  navigate('nfc.taps');
  render(ui());
  await screen.findByRole('button', { name: /nfc.taps/, pressed: true });
  fireEvent.change(screen.getByLabelText(/deviceId/), { target: { value: 'phone' } });
  fireEvent.click(screen.getByRole('button', { name: 'Simulate access' }));
  await screen.findByText('lookup-grant');
  expect(screen.getByText('Ordinary tap')).toBeVisible();
  expect(screen.getByText('Optional tag lookup')).toBeVisible();
  expect(screen.getByText('allow')).toBeVisible();
  expect(screen.getByText('deny')).toBeVisible();
  expect(screen.getByText('Policy revision 4')).toBeVisible();
  const panel = screen.getByRole('heading', { name: 'Simulation' }).parentElement;
  const optional = screen.getByText('Optional tag lookup').parentElement;
  expect(panel).toHaveTextContent('tap-service');
  expect(optional).toHaveTextContent('app');
  expect(optional).toHaveTextContent('admin');
  expect(optional).not.toHaveTextContent('tap-service');
  fireEvent.change(screen.getByLabelText(/Simulated role/), { target: { value: 'reader' } });
  expect(document.body.textContent).not.toMatch(/lookup-grant|primary-grant|explicit_denial|req-1|tap-service/);
  fireEvent.click(screen.getByRole('button', { name: 'Simulate access' }));
  await screen.findByText('lookup-grant');
  expect(screen.getAllByText('allow')).toHaveLength(2);
});

it('keeps a suppressed secondary private and clears unresolved results when selecting another operation', async () => {
  const model = household({});
  const post = model.openApi.paths[householdPath].post;
  const map = post['x-dayside-iam'].variants.map;
  post['x-dayside-iam'].variants = { map: { ...map, additionalActions: [] } };
  const { simulate } = install(model);
  simulate.mockResolvedValueOnce(json({ effect: 'allow', mode: 'simulation', additionalPermissions: { decisions: [], unresolved: true } }))
    .mockResolvedValueOnce(json({ effect: 'allow', mode: 'simulation' }));
  navigate('nfc.household~map');
  render(ui());
  await screen.findByRole('button', { name: /Household tags/, pressed: true });
  fireEvent.click(screen.getByRole('button', { name: 'Simulate access' }));
  await screen.findByText('Additional permissions could not be resolved.');
  expect(document.body.textContent).not.toMatch(/nfc.household.read|tag_lookup/);
  fireEvent.click(screen.getByRole('button', { name: /Update fixture/ }));
  expect(document.body.textContent).not.toMatch(/could not be resolved|req-1/);
  fireEvent.click(screen.getByRole('button', { name: 'Simulate access' }));
  await screen.findByText('Simulation request ID: req-1');
  expect(document.body.textContent).not.toMatch(/could not be resolved|Optional tag lookup/);
});

it('shows the elapsed time, status, headers and schema mismatch without leaking a bearer marker', async () => {
  const marker = 'invented-memory-marker';
  const { send } = install();
  const clock = vi.spyOn(performance, 'now');
  send.mockImplementationOnce(async () => {
    clock.mockReturnValue(131.4);
    return json([marker]);
  });
  const clipboard = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { writeText: clipboard } });
  const log = vi.spyOn(console, 'log');
  const error = vi.spyOn(console, 'error');
  const warn = vi.spyOn(console, 'warn');
  navigate('fixture.update');
  const { rerender } = render(ui());
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  load();
  fireEvent.click(screen.getByLabelText('Authentication', { selector: 'input' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Memory-only bearer token' }));
  fireEvent.change(screen.getByLabelText('Bearer token'), { target: { value: marker } });
  fireEvent.click(screen.getByRole('button', { name: 'Copy redacted cURL' }));
  await screen.findByText('Redacted cURL copied.');
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  clock.mockReturnValue(100);
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await screen.findByText('Response body does not match its schema.');
  for (const name of ['HTTP 200', '31 ms', 'content-type: application/json', 'x-request-id: req-1']) {
    expect(screen.getByText(name)).toBeVisible();
  }
  expect(JSON.stringify([window.location.href, window.history.state, localStorage, sessionStorage,
    clipboard.mock.calls, document.body.textContent, log.mock.calls, error.mock.calls, warn.mock.calls])).not.toContain(marker);
  rerender(ui({ ...identity, personId: 'next' }));
  expect(screen.queryByLabelText('Bearer token')).toBeNull();
  expect(screen.queryByText('HTTP 200')).toBeNull();
});

function ExplorerNavigation({ session = identity }) {
  const { search, state } = useLocation();
  const go = useNavigate();
  return <>
    <Link to="?operation=fixture.update">Old link</Link>
    <Link to="?operation=nfc.household~map">New link</Link>
    <Link to="?operation=removed">Missing link</Link>
    <Link to="?operation=platform.health.root">Documentation link</Link>
    <button onClick={() => go(-1)}>Back</button>
    <output>{search}{JSON.stringify(state)}</output>
    {ui(session)}
  </>;
}

it('cancels the active operation and clears the bearer across old and new links and Back', async () => {
  const { send } = install(household());
  const marker = 'memory-only-fixture';
  let finish;
  send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<MemoryRouter><ExplorerNavigation /></MemoryRouter>);
  fireEvent.click(screen.getByRole('link', { name: 'Old link' }));
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  load();
  fireEvent.click(screen.getByLabelText('Authentication', { selector: 'input' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Memory-only bearer token' }));
  fireEvent.change(screen.getByLabelText('Bearer token'), { target: { value: marker } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirm this exact request/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('link', { name: 'New link' }));
  expect(send.mock.calls[0][1].signal.aborted).toBe(true);
  await screen.findByRole('button', { name: /Household tags .*map/, pressed: true });
  expect(body()).toEqual({ op: 'map' });
  expect(screen.queryByLabelText('Bearer token')).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Missing link' }));
  await screen.findByText('This operation is unavailable.');
  expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
  expect(screen.queryByLabelText('JSON body')).toBeNull();
  await act(async () => finish(json({ stale: true })));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await screen.findByRole('button', { name: /Household tags .*map/, pressed: true });
  expect(body()).toEqual({ op: 'map' });
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(await screen.findByRole('button', { name: /Update fixture/, pressed: true })).toBeVisible();
  expect(screen.queryByLabelText('Bearer token')).toBeNull();
  expect(document.body.textContent).not.toMatch(/req-1|memory-only-fixture/);
  expect(send).toHaveBeenCalledTimes(1);
});

it('ignores forged methods and keeps an unsupported visible operation documentary', async () => {
  const model = structuredClone(catalog);
  const publicEntry = { operationId: 'bad.method', summary: 'Not reviewed',
    'x-dayside-iam': { variants: { '': { action: null, access: 'public' } } } };
  model.openApi.paths['/api/v1/other'] = { trace: publicEntry, GET: publicEntry,
    'x-dayside-any-method': publicEntry, additionalOperations: { POST: publicEntry } };
  install(model);
  navigate('bad.method');
  render(ui());
  await screen.findByText('This operation is unavailable.');
  expect(screen.queryByRole('button', { name: /Not reviewed/ })).toBeNull();
});

const follow = name => fireEvent.click(screen.getByRole('link', { name }));
const back = () => fireEvent.click(screen.getByRole('button', { name: 'Back' }));

it('rechecks each operation link and Back before exposing an old editor', async () => {
  const model = household();
  const { fetcher, send } = install(model);
  const reduced = household();
  delete reduced.openApi.paths['/api/v1/fixture'];
  let settle;
  fetcher.mockResolvedValueOnce(json(model))
    .mockReturnValueOnce(new Promise(resolve => { settle = resolve; }))
    .mockResolvedValueOnce(json(reduced))
    .mockResolvedValueOnce(json(reduced));
  render(<MemoryRouter initialEntries={['/?operation=fixture.update']}><ExplorerNavigation /></MemoryRouter>);
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  follow('New link');
  expect(screen.getByText('Loading authorized operations…')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
  expect(screen.queryByLabelText('JSON body')).toBeNull();
  await act(async () => settle(json(reduced)));
  expect(body()).toEqual({ op: 'map' });
  expect(screen.queryByRole('button', { name: /Update fixture/ })).toBeNull();
  back();
  expect(screen.queryByLabelText('JSON body')).toBeNull();
  await screen.findByText('This operation is unavailable.');
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(send).not.toHaveBeenCalled();
});

it.each([401, 403])('keeps a %i catalog refusal on Back until deliberate Retry', async status => {
  const model = household();
  const { fetcher, send } = install(model);
  fetcher.mockResolvedValueOnce(json(model)).mockResolvedValueOnce(json({}, status));
  render(<MemoryRouter initialEntries={['/?operation=fixture.update']}><ExplorerNavigation /></MemoryRouter>);
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  follow('New link');
  await screen.findByRole('alert');
  back();
  expect(screen.getByRole('alert')).toHaveTextContent('API Explorer access denied');
  expect(screen.queryByLabelText('JSON body')).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(send).not.toHaveBeenCalled();
});

function issueRole() {
  fireEvent.change(screen.getByLabelText('Assumed role ID'), { target: { value: 'reader' } });
  fireEvent.change(screen.getByLabelText('Reason for assumption'), { target: { value: 'synthetic exercise' } });
  fireEvent.click(screen.getByRole('button', { name: 'Request assumption' }));
}

it('cancels a pending assumption and clears the draft when switching variants', async () => {
  const { fetcher, send } = install(household());
  let finish;
  render(ui());
  fireEvent.click(await screen.findByRole('button', { name: /Household tags .*map/ }));
  fetcher.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  issueRole();
  const issue = fetcher.mock.calls[1][1];
  fireEvent.click(screen.getByRole('button', { name: /Household tags .*remove/ }));
  await act(async () => finish(json({ opaqueHandle: 'fixture-handle' })));
  expect(issue.signal.aborted).toBe(true);
  expect(body()).toEqual({ op: 'remove' });
  expect(screen.getByLabelText('Authentication', { selector: 'input' })).toHaveValue('Current browser session');
  expect(screen.getByLabelText('Assumed role ID')).toHaveValue('');
  expect(screen.getByLabelText('Reason for assumption')).toHaveValue('');
  expect(screen.queryByText(/Assumption request ID/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Exit assumption' })).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it('retains an issued handle only for explicit exit after choosing another operation', async () => {
  const { fetcher, send } = install(household());
  render(ui());
  fireEvent.click(await screen.findByRole('button', { name: /Household tags .*map/ }));
  fetcher.mockResolvedValueOnce(json({ opaqueHandle: 'fixture-handle' }));
  issueRole();
  await screen.findByRole('button', { name: 'Exit assumption' });
  fireEvent.click(screen.getByRole('button', { name: /Household tags .*remove/ }));
  expect(screen.getByLabelText('Authentication', { selector: 'input' })).toHaveValue('Current browser session');
  expect(screen.queryByText(/Assumption request ID/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  fetcher.mockResolvedValueOnce(json({}));
  fireEvent.click(screen.getByRole('button', { name: 'Exit assumption' }));
  await screen.findByRole('button', { name: 'Request assumption' });
  expect(fetcher.mock.calls.at(-1)[1]).toMatchObject({ method: 'DELETE', headers: { 'X-Explorer-Assumption': 'fixture-handle' } });
  expect(send).not.toHaveBeenCalled();
});

it('loads, copies and sends the filtered playback example without the redacted session', async () => {
  const query = (name, example) => ({ name, in: 'query', required: false, schema: { type: 'string' }, example });
  const playback = {
    operationId: 'play.item.get', security: [{ session: [] }, { sessionCookie: [] }, { device: [] }],
    parameters: [
      { name: 'source', in: 'path', required: true, schema: { type: 'string' }, example: 'example:garden-tour' },
      query('maxResolution', '720'), query('maxVideoBitrate', '4000'), query('transcode'), query('adaptive'),
      query('resume', 'false'), query('bookmark', 'true'), query('unplayable', 'true'),
      query('session', '[redacted]'), query('display', 'den'), query('client', 'example-player'),
    ],
    responses: { 200: { description: 'What to play and where to start' } },
    'x-dayside-iam': { variants: { '': { action: 'play.read', access: 'protected', effects: ['read', 'write'] } } },
  };
  const model = { ...catalog, openApi: { paths: { '/api/v1/play/{source}': { get: playback } } } };
  const { send, simulate } = install(model);
  const clipboard = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { writeText: clipboard } });
  navigate('play.item.get');
  render(ui());
  await screen.findByRole('button', { name: 'Load example' });
  load();
  const session = screen.getByLabelText('session (query)');
  expect(session).toHaveValue('');
  expect(screen.getByRole('textbox', { name: /source \(path\)/ })).toHaveValue('example:garden-tour');
  expect(send).not.toHaveBeenCalled();
  const copy = screen.getByRole('button', { name: 'Copy redacted cURL' });
  const submit = screen.getByRole('button', { name: 'Send request' });
  const explain = screen.getByRole('button', { name: 'Simulate access' });
  const confirm = screen.getByRole('checkbox', { name: /Confirm this exact request/ });
  fireEvent.click(confirm);
  fireEvent.change(session, { target: { value: 'invented-session-marker' } });
  expect(confirm).toBeDisabled();
  expect(copy).toBeDisabled();
  expect(submit).toBeDisabled();
  expect(explain).toBeDisabled();
  fireEvent.click(explain);
  expect(simulate).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain('invented-session-marker');
  load();
  expect(session).toHaveValue('');
  fireEvent.click(copy);
  await screen.findByText('Redacted cURL copied.');
  expect(clipboard.mock.calls[0][0]).toContain('/api/v1/play/REDACTED?maxResolution=');
  expect(clipboard.mock.calls[0][0]).not.toMatch(/session|garden-tour|invented-session-marker/);
  fireEvent.click(explain);
  await screen.findByText('grant-1');
  expect(JSON.parse(simulate.mock.calls[0][1].body).params).not.toHaveProperty('session');
  fireEvent.click(confirm);
  fireEvent.click(submit);
  await screen.findByText('Request ID: req-1');
  expect(send).toHaveBeenCalledTimes(1);
  const [target, options] = send.mock.calls[0];
  expect(new URL(target).pathname).toBe('/api/v1/play/example%3Agarden-tour');
  expect(new URL(target).searchParams.get('maxResolution')).toBe('720');
  expect(new URL(target).searchParams.has('session')).toBe(false);
  expect(options).toMatchObject({ method: 'GET', credentials: 'same-origin' });
});

it('preserves the exit action without reusing the issued role on a new direct link', async () => {
  const model = household();
  const { fetcher, send } = install(model);
  render(<MemoryRouter initialEntries={['/?operation=fixture.update']}><ExplorerNavigation /></MemoryRouter>);
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  fetcher.mockResolvedValueOnce(json({ opaqueHandle: 'fixture-handle' }));
  issueRole();
  await screen.findByRole('button', { name: 'Exit assumption' });
  follow('New link');
  await screen.findByRole('button', { name: /Household tags .*map/, pressed: true });
  expect(screen.getByLabelText('Authentication', { selector: 'input' })).toHaveValue('Current browser session');
  expect(screen.queryByText(/Assumption request ID/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  fetcher.mockResolvedValueOnce(json({}));
  fireEvent.click(screen.getByRole('button', { name: 'Exit assumption' }));
  await screen.findByRole('button', { name: 'Request assumption' });
  expect(fetcher.mock.calls.at(-1)[1]).toMatchObject({ method: 'DELETE', headers: { 'X-Explorer-Assumption': 'fixture-handle' } });
  expect(send).not.toHaveBeenCalled();
});

function withHealthCheck() {
  const model = household();
  model.openApi.paths['/healthz'] = { 'x-dayside-any-method': {
    operationId: 'platform.health.root', summary: 'Health check',
    'x-dayside-iam': { variants: { '': { action: null, access: 'public' } } },
  } };
  return model;
}

async function openReducedCatalog() {
  const model = withHealthCheck();
  const reduced = { ...model, permissions: model.permissions.filter(row => row.id !== 'explorer.assume') };
  const { fetcher, send, simulate } = install(model);
  const view = policyRevision => <MemoryRouter initialEntries={['/?operation=fixture.update']}>
    <ExplorerNavigation session={{ ...identity, policyRevision }} />
  </MemoryRouter>;
  const { rerender } = render(view(1));
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  fireEvent.change(screen.getByLabelText('Subject account ID'), { target: { value: 'old-subject' } });
  fireEvent.change(screen.getByLabelText('Resource ID'), { target: { value: 'old-resource' } });
  fetcher.mockResolvedValueOnce(json({ opaqueHandle: 'fixture-handle' }));
  issueRole();
  await screen.findByRole('button', { name: 'Exit assumption' });
  expect(screen.getByText(/reader · old-subject · app\/old-resource/)).toBeVisible();

  const hidden = () => {
    expect(document.body.textContent).not.toMatch(/old-subject|old-resource|reader|fixture-handle|Assumption request ID/);
    expect(screen.queryByRole('button', { name: /Exit assumption|Request assumption/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Live assumption' })).toBeNull();
  };
  fetcher.mockResolvedValueOnce(json(reduced));
  rerender(view(2));
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  hidden();
  expect(screen.getByLabelText('Authentication', { selector: 'input' })).toHaveValue('Current browser session');
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  return { fetcher, send, simulate, hidden };
}

it('keeps assumption details private after a revision and allows only explicit exit on a later eligible operation', async () => {
  const { fetcher, send, simulate, hidden } = await openReducedCatalog();
  follow('Missing link');
  await screen.findByText('This operation is unavailable.');
  hidden();
  expect(screen.queryByRole('button', { name: 'Forget previous assumption' })).toBeNull();
  follow('Documentation link');
  await screen.findByText(/Documentation only/);
  hidden();
  expect(screen.queryByRole('button', { name: 'Forget previous assumption' })).toBeNull();
  expect(screen.queryByLabelText('Authentication')).toBeNull();

  follow('New link');
  await screen.findByRole('button', { name: 'Exit assumption' });
  expect(screen.queryByRole('button', { name: 'Forget previous assumption' })).toBeNull();
  expect(document.body.textContent).not.toMatch(/old-subject|old-resource|reader|fixture-handle|Assumption request ID/);
  expect(screen.getByLabelText('Authentication', { selector: 'input' })).toHaveValue('Current browser session');
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/assumption'))).toHaveLength(1);
  fetcher.mockResolvedValueOnce(json({}));
  fireEvent.click(screen.getByRole('button', { name: 'Exit assumption' }));
  await screen.findByRole('button', { name: 'Request assumption' });
  expect(fetcher.mock.calls.at(-1)[1]).toMatchObject({ method: 'DELETE', headers: { 'X-Explorer-Assumption': 'fixture-handle' } });
  expect(send).not.toHaveBeenCalled();
  expect(simulate).not.toHaveBeenCalled();
});

it.each([
  ['Missing link', 'This operation is unavailable.'],
  ['Documentation link', /Documentation only/],
])('hides an issued role on %s even when the catalog still permits assumptions', async (link, notice) => {
  const { fetcher, send } = install(withHealthCheck());
  render(<MemoryRouter initialEntries={['/?operation=fixture.update']}><ExplorerNavigation /></MemoryRouter>);
  await screen.findByRole('button', { name: /Update fixture/, pressed: true });
  fetcher.mockResolvedValueOnce(json({ opaqueHandle: 'fixture-handle' }));
  issueRole();
  await screen.findByRole('button', { name: 'Exit assumption' });
  follow(link);
  await screen.findByText(notice);
  expect(screen.queryByRole('button', { name: /assumption/i })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Live assumption' })).toBeNull();
  expect(document.body.textContent).not.toMatch(/reader|Assumption request ID|fixture-handle/);
  back();
  await screen.findByRole('button', { name: 'Exit assumption' });
  expect(screen.getByLabelText('Authentication', { selector: 'input' })).toHaveValue('Current browser session');
  expect(document.body.textContent).not.toMatch(/reader|Assumption request ID|fixture-handle/);
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/assumption'))).toHaveLength(1);
  expect(send).not.toHaveBeenCalled();
});

it('requires deliberate local discard and fresh confirmation to resume after losing permission', async () => {
  const { fetcher, send, simulate, hidden } = await openReducedCatalog();
  load();
  const auth = screen.getByLabelText('Authentication', { selector: 'input' });
  const submit = screen.getByRole('button', { name: 'Send request' });
  const confirm = screen.getByRole('checkbox', { name: /Confirm this exact request/ });
  expect(auth).toBeDisabled();
  expect(confirm).toBeDisabled();
  expect(submit).toBeDisabled();
  expect(screen.getByText(/Forget it in this browser to continue\. This won’t send a request\./)).toBeVisible();
  const before = fetcher.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Forget previous assumption' }));
  expect(fetcher).toHaveBeenCalledTimes(before);
  expect(send).not.toHaveBeenCalled();
  expect(simulate).not.toHaveBeenCalled();
  hidden();
  expect(screen.queryByRole('button', { name: 'Forget previous assumption' })).toBeNull();
  expect(auth).toBeEnabled();
  expect(auth).toHaveValue('Current browser session');
  expect(confirm).toBeEnabled();
  expect(confirm).not.toBeChecked();
  expect(submit).toBeDisabled();
  fireEvent.click(confirm);
  fireEvent.click(submit);
  await screen.findByText('Request ID: req-1');
  expect(send).toHaveBeenCalledTimes(1);
  const request = send.mock.calls[0][1];
  expect(request.credentials).toBe('same-origin');
  expect(request.headers).not.toHaveProperty('X-Explorer-Assumption');
  expect(request.headers).not.toHaveProperty('Authorization');
  expect(JSON.parse(request.body)).toEqual({ count: 1 });
});

it('clears an expired credential while keeping the reduced catalog locked until acknowledgement', async () => {
  const timer = vi.spyOn(globalThis, 'setTimeout');
  const { fetcher, send, hidden } = await openReducedCatalog();
  const expiry = timer.mock.calls.findLast(([, delay]) => delay > 240000);
  expect(expiry).toBeDefined();
  act(() => expiry[0]());
  hidden();
  const auth = screen.getByLabelText('Authentication', { selector: 'input' });
  expect(auth).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  const before = fetcher.mock.calls.length;
  expect(screen.getByText('The previous assumption expired. Choose Continue to use your browser session.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Continue with browser session' }));
  expect(fetcher).toHaveBeenCalledTimes(before);
  expect(auth).toBeEnabled();
  expect(send).not.toHaveBeenCalled();
});

test("never runs an operation on entry", async () => {
  expect(resolveDocsTarget('nfc.household~map', [], 'v0', 'v0')).toBe('unavailable')
  expect(resolveDocsTarget('nfc.household~map', ['nfc.household~read'], 'v0', 'v1')).toBe('unavailable');
  const visible = ['nfc.household~map'];
  expect(resolveDocsTarget('nfc.household~map', visible, 'v0', 'v0')).toBe('ready');
  expect(resolveDocsTarget('nfc.household~map', visible, 'v0', 'v1')).toBe('mismatch');
  expect(resolveDocsTarget('nfc.household~map', visible, '', '')).toBe('mismatch');

  const { fetcher } = install(household());
  navigate('nfc.household~map');
  const loggedOut = render(ui({ ...identity, state: 'signed-out' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/sign in/i);
  expect(fetcher).not.toHaveBeenCalled();
  loggedOut.unmount();
  for (let i = 0; i < 2; i++) {
    const view = render(ui());
    await screen.findByText(/cannot verify the documentation revision/i);
    expect(body()).toEqual({ op: 'map' });
    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    view.unmount();
  }
  expect(fetcher.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
    ['/api/v1/admin/api-explorer/catalog', 'GET'], ['/api/v1/admin/api-explorer/catalog', 'GET'],
  ]);
});

it.each(['nfc.household', 'nfc.household~map', 'nfc.household~PRIVATE_CANARY', '',
  'fixture.update&operation=removed', 'fixture.update&token=PRIVATE_CANARY', 'fixture.update&revision=v0'])(
  'keeps missing, restricted or malformed links opaque for %s', async query => {
    const { send } = install(catalog);
    window.history.replaceState(null, '', '/?operation=' + query);
    render(ui());
    await screen.findByText('This operation is unavailable.');
    expect(document.body.textContent).not.toMatch(/PRIVATE_CANARY|nfc.household|documentation revision/i);
    expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

it.each(['unknown', 'stale', 'matching', 'unpublished'])('checks %s local documentation before linking back', async state => {
  const model = household();
  const id = 'nfc.household~read';
  const revision = 'a'.repeat(40);
  model.sourceSha = state === 'unknown' ? 'unknown' : revision;
  model.docs = { sourceSha: state === 'stale' ? 'b'.repeat(40) : model.sourceSha,
    publishedIds: state === 'unpublished' ? [] : [id] };
  model.openApi.paths[householdPath].post['x-dayside-iam'].variants.read.effects = ['read'];
  const { send } = install(model);
  navigate(id);
  render(ui());
  const submit = await screen.findByRole('button', { name: 'Send request' });
  expect(submit).toBeDisabled();
  if (state === 'matching') {
    const link = screen.getByRole('link', { name: /documentation/i });
    expect(link).toHaveAttribute('href', 'https://daysidestation.dev/docs/http/nfc.household~read/');
    expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
  } else {
    expect(screen.queryByRole('link')).toBeNull();
    if (state === 'stale') expect(screen.getByText(/different software revision/i)).toHaveTextContent(revision);
  }
  fireEvent.click(screen.getByRole('checkbox'));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await screen.findByText('Request ID: req-1');
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ op: 'read' });
  expect(submit).toBeDisabled();
});
