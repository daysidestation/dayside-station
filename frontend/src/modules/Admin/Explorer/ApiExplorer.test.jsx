import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { AccessSessionContext } from '../../Auth/useAccessSession.js';
import ApiExplorer from './ApiExplorer.jsx';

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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('requires confirmation for the exact mutation', async () => {
  const { send: sendAfterEdit, simulate } = install();
  render(ui());
  fireEvent.click(await screen.findByRole('button', { name: /Update fixture/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Load example' }));
  fireEvent.click(screen.getByRole('button', { name: 'Simulate access' }));
  await screen.findByText('grant-1');
  expect(simulate).toHaveBeenCalledTimes(1);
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
