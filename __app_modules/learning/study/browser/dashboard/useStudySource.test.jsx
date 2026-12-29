// @vitest-environment dayside-dom
import { render, screen, cleanup, act } from '@testing-library/react';
import { it, expect, vi, afterEach } from 'vitest';
import { DaysideAPI } from '@/lib/api.mjs';
import { useStudySource, refreshStudySource } from './useStudySource.js';

vi.mock('@/lib/api.mjs', async orig => ({ ...await orig(), DaysideAPI: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const scope = { owner: 'member', household: 'home' };
function Tile({ name, account = scope }) {
  const { data, error } = useStudySource(account, { name, kind: 'scripture' }, 'read');
  return <span>{error ? 'Denied' : data?.title}</span>;
}
it('deduplicates tiles and clears only the revoked list', async () => {
  DaysideAPI.mockImplementation(async path => ({ title: path.includes('family') ? 'Matthew 1' : 'Luke 1' }));
  render(<><Tile name="family" /><Tile name="family" /><Tile name="personal" /></>);
  expect(await screen.findAllByText('Matthew 1')).toHaveLength(2);
  expect(DaysideAPI).toHaveBeenCalledTimes(2);
  DaysideAPI.mockRejectedValueOnce(Object.assign(new Error(), { status: 403 }));
  await act(async () => { await refreshStudySource(scope, 'family').catch(() => {}); });
  expect(screen.queryByText('Matthew 1')).toBeNull();
  expect(screen.getAllByText('Denied')).toHaveLength(2);
  expect(screen.getByText('Luke 1')).toBeTruthy();
  expect(DaysideAPI).toHaveBeenCalledTimes(3);
});
it('keeps an open list when a refresh gets no answer, and says so', async () => {
  function List() {
    const { data, error } = useStudySource(scope, { name: 'family', kind: 'scripture' }, 'read');
    return <span>{data?.title ?? 'Nothing'} {error && 'Not refreshed'}</span>;
  }
  DaysideAPI.mockResolvedValueOnce({ title: 'Matthew 1' });
  render(<List />);
  await screen.findByText('Matthew 1');
  DaysideAPI.mockRejectedValueOnce(Object.assign(new Error(), { status: 503 }));
  await act(async () => { await refreshStudySource(scope); });
  expect(screen.getByText('Matthew 1 Not refreshed')).toBeTruthy();
  DaysideAPI.mockRejectedValueOnce(Object.assign(new Error(), { status: 404 }));
  await act(async () => { await refreshStudySource(scope); });
  expect(screen.getByText('Nothing Not refreshed')).toBeTruthy();
});
it('discards a previous account response', async () => {
  let resolve;
  DaysideAPI.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue({ title: 'New' });
  const { rerender } = render(<Tile name="family" />);
  rerender(<Tile name="family" account={{ ...scope, owner: 'other' }} />);
  await screen.findByText('New');
  await act(async () => resolve({ title: 'Old' }));
  expect(screen.queryByText('Old')).toBeNull();
});

it('refreshes loaded curriculum pages and keeps a later resume candidate', async () => {
  const source = { name: 'course', kind: 'media', paced: false };
  function Course() {
    const { data, loadMore } = useStudySource(scope, source);
    return <button onClick={loadMore}>{data?.next.title} {data?.items.length}</button>;
  }
  DaysideAPI.mockImplementation(async path => {
    const first = !path.includes('cursor=');
    const next = first ? { title: 'Intro' } : { title: 'Resume', seconds: 78 };
    return { source, items: [next], next, cursor: first ? 'second' : null };
  });
  render(<Course />);
  const more = await screen.findByText('Intro 1');
  await act(async () => more.click());
  await screen.findByText('Resume 2');
  await act(async () => { await refreshStudySource(scope); });
  expect(screen.getByText('Resume 2')).toBeTruthy();
  expect(DaysideAPI).toHaveBeenCalledTimes(4);
});
