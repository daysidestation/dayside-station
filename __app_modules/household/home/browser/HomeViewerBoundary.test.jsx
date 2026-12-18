import { act, render, screen, waitFor } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { AccessSessionContext } from '@/modules/Auth/useAccessSession.js';
import { HomeViewerBoundary } from './HomeApp.jsx';
import { useEntityHistory } from './history/useEntityHistory.js';
import { useHomeEntities } from './entities/useHomeEntities.js';
import { useTimeline } from './today/useTimeline.js';

const reads = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: reads }));

function Probe() {
  const entities = useHomeEntities();
  const history = useEntityHistory('light.a', '24h');
  const timeline = useTimeline('today');
  return <><output>{JSON.stringify([entities.entities, history.history, timeline.timeline])}</output>
    <button onClick={() => { entities.reload(); history.reload(); timeline.reload(); }}>Refresh</button></>;
}

it('discards all three prior viewer results and in-flight refreshes on a session switch', async () => {
  const pending = [];
  reads.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
  const viewer = accountId => <AccessSessionContext.Provider value={{ householdId: 'home', accountId, personId: accountId, sessionId: accountId }}>
    <HomeViewerBoundary><Probe /></HomeViewerBoundary>
  </AccessSessionContext.Provider>;
  const value = name => ({ entities: [{ id: name }], kind: name, lanes: [name] });
  const view = render(viewer('alice'));
  await waitFor(() => expect(pending).toHaveLength(3));
  await act(async () => pending.splice(0).forEach(resolve => resolve(value('alice-private'))));
  expect(screen.getByRole('status').textContent).toContain('alice-private');
  act(() => screen.getByRole('button').click());
  await waitFor(() => expect(pending).toHaveLength(3));
  const old = pending.splice(0);
  view.rerender(viewer('bob'));
  expect(screen.getByRole('status').textContent).not.toContain('alice-private');
  await waitFor(() => expect(pending).toHaveLength(3));
  await act(async () => old.forEach(resolve => resolve(value('stale-private'))));
  expect(screen.getByRole('status').textContent).toBe('[[],null,null]');
  await act(async () => pending.forEach(resolve => resolve(value('bob-current'))));
  expect(screen.getByRole('status').textContent).toContain('bob-current');
});
