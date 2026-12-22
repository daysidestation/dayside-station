import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import EffectiveAccess from './EffectiveAccess.jsx';
import { daysideApiResponse } from '../../../lib/api.mjs';

vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const data = householdId => ({ householdId, revision: 1, effectiveSubjects: [{ kind:'person', id:'pat', label:'Pat',
  actions: [{ id:'finance.overview.read', resources: [{ type:'app', id:'finance', label:'Finance' }] }] }] });
const response = (reason, requestId) => ({ ok: true, headers: { get: () => requestId }, json: async () => ({
  effect: 'deny', reason, sources: [], policyRevision: 1, conditional: false,
}) });
it('discards a delayed response after household change', async () => {
  let finish;
  daysideApiResponse.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(response('New household result', 'new'));
  const ui = household => <MantineProvider><EffectiveAccess data={data(household)} /></MantineProvider>;
  const { rerender } = render(ui('home'));
  fireEvent.click(screen.getByRole('button', { name: 'Explain access' }));
  rerender(ui('other'));
  fireEvent.click(screen.getByRole('button', { name: 'Explain access' }));
  expect(await screen.findByText('New household result')).toBeTruthy();
  await act(async () => finish(response('Old household result', 'old')));
  expect(screen.queryByText('Old household result')).toBeNull();
  expect(screen.getByText('Support reference new')).toBeTruthy();
});

it('discards an old resource response and keeps the error reference for the current filter', async () => {
  let finish;
  daysideApiResponse.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ ok: false, status: 409, headers: { get: () => 'stale-reference' } });
  const ui = id => {
    const model = data('home');
    model.effectiveSubjects[0].actions[0].resources[0].id = id;
    return <MantineProvider><EffectiveAccess data={model} /></MantineProvider>;
  };
  const { rerender } = render(ui('finance'));
  fireEvent.click(screen.getByRole('button', { name: 'Explain access' }));
  expect(screen.getByRole('status').textContent).toContain('Reviewing access');
  rerender(ui('finance-replacement'));
  fireEvent.click(screen.getByRole('button', { name: 'Explain access' }));
  expect(await screen.findByText('Support reference stale-reference')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('policy or resources changed');
  await act(async () => finish(response('Old resource result', 'old')));
  expect(screen.queryByText('Old resource result')).toBeNull();
});
