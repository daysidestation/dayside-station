import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import PolicyReview from './PolicyReview.jsx';
import AccessSettings from './AccessSettings.jsx';

const { call, reload } = vi.hoisted(() => ({ call: vi.fn(), reload: vi.fn() }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: call }));
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: () => ({
  data: { householdId: 'home', revision: 3, canChange: true, permissions: [], services: [], history: [
    { kind: 'published', oldRevision: 1, newRevision: 2, receipt: 'receipt', affectedCount: 1, at: 1 },
  ] }, reload,
}) }));

afterEach(cleanup);

it('renders affected people, before and after and explicitly confirms or cancels recovery', () => {
  const publish = vi.fn();
  const cancel = vi.fn();
  const preview = { revision: 3, sourceRevision: 1, changes: [
    { subject: { kind: 'person', id: 'pat' }, action: 'finance.enter', resource: { type: 'app', id: 'finance' },
      before: { effect: 'allow', access: 'conditional', sources: ['personal'] }, after: { effect: 'deny', access: 'denied', sources: [] } },
  ] };
  render(<MantineProvider><PolicyReview preview={preview} onPublish={publish} onCancel={cancel} /></MantineProvider>);
  expect(screen.getByText(/restore revision 1/i)).toBeTruthy();
  expect(screen.getByText('pat')).toBeTruthy();
  expect(screen.getByText(/conditional/)).toBeTruthy();
  expect(screen.getByText(/denied/)).toBeTruthy();
  expect(publish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Publish policy' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(publish).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('announces a stale edit with the support reference and refresh control', () => {
  const refresh = vi.fn();
  render(<MantineProvider><PolicyReview failure={{ status: 409, requestId: 'support-id' }} onRefresh={refresh} /></MantineProvider>);
  expect(screen.getByRole('alert').textContent).toMatch(/support-id/);
  fireEvent.click(screen.getByRole('button', { name: /refresh/i }));
  expect(refresh).toHaveBeenCalledTimes(1);
});


it('uses server response correlation for restore preview, activation and stale-edit refresh', async () => {
  call.mockReset();
  reload.mockReset();
  call.mockResolvedValueOnce({ ok: true, headers: new Headers({ 'X-Request-Id': 'preview-id' }),
    json: async () => ({ digest: 'preview-digest', diff: { kind: 'restore', sourceRevision: 1 }, changes: [] }) });
  call.mockResolvedValueOnce({ ok: false, status: 409, headers: new Headers({ 'X-Request-Id': 'stale-id' }) });
  render(<MantineProvider><AccessSettings /></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Preview restore revision 1' }));
  await screen.findByText('Support reference preview-id');
  expect(call).toHaveBeenCalledWith('api/v1/admin/access/preview', { method: 'POST', data: {
    revision: 3, candidate: { householdId: 'home', kind: 'restore', sourceRevision: 1 },
  } });
  expect(call).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Publish policy' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('stale-id'));
  expect(call).toHaveBeenLastCalledWith('api/v1/admin/access/activate', { method: 'POST', data: { revision: 3, digest: 'preview-digest' } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh policy' }));
  expect(reload).toHaveBeenCalledTimes(1);
});

it('retains the preview support reference if its response body cannot be parsed', async () => {
  call.mockReset();
  call.mockResolvedValueOnce({ ok: true, headers: new Headers({ 'X-Request-Id': 'unreadable-preview' }),
    json: async () => { throw new SyntaxError('invalid json'); } });
  render(<MantineProvider><AccessSettings /></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Preview restore revision 1' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('unreadable-preview'));
});

it('names the assigned role and says the grant takes effect', () => {
  const decision = (effect, sources) => ({ effect, sources, access: 'conditional',
    effective: { effect: 'deny', conditional: true, reason: 'foreign_resource', sources, unmetConditions: ['session'] } });
  const preview = { revision: 2, diff: { assignmentChanges: [{ before: null,
    after: { id: 'a', roleId: 'role-2', subject: { kind: 'person', id: 'pat' }, resource: null } }] },
  changes: [{ subject: { kind: 'person', id: 'pat' }, action: 'calendar.read', resource: { type: 'router', id: null },
    before: decision('deny', []), after: decision('allow', ['role.1']) }] };
  render(<MantineProvider><PolicyReview preview={preview} roles={[{ id: 'role-2', name: 'Calendar helper' }]} /></MantineProvider>);
  expect(screen.getByText('Assign Calendar helper')).toBeTruthy();
  expect(screen.getAllByText('Allowed when signed in')).toHaveLength(1);
  expect(screen.getAllByText(/Conditional · deny/)).toHaveLength(1);
});
