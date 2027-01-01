import { Profiler } from 'react';
import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import StudentPanel from './StudentPanel.jsx';

const profile = { currentUser: { id: 'a', name: 'Alpha' } };
vi.mock('../identity/SchoolProfileContext.jsx', () => ({ useSchoolProfile: () => profile }));
const ok = data => ({ ok: true, data });
const pending = Promise.withResolvers();
const next = Promise.withResolvers();
const api = {
  report: async id => id === 'a' ? ok({ learners: [{ id, reports: [
    { program: 'quiz', label: 'Practice', next: { label: 'Old activity' } },
  ] }] }) : next.promise,
  results: async () => ok([]),
  wallet: async id => id === 'a' ? pending.promise : ok({ balance: 7 }),
  agendaPreview: async () => ok({ sections: [] }),
  periods: async () => ok([{ periodId: 'term', startsAt: '2000', endsAt: '2100' }]),
  reportCard: async () => ok({ courses: [] }),
  reviewLearner: async id => ok(id === 'a' ? [{ itemId: 'note', kind: 'note', note: 'Old feedback' }] : []),
};
vi.mock('../runtime/useSchoolApi.js', () => ({ useSchoolApi: () => api }));

it('drops old navigation and feedback in the first new commit and ignores a late wallet', async () => {
  const commits = [];
  const panel = <Profiler id="student" onRender={() => commits.push(document.body.textContent)}>
    <StudentPanel onOpen={vi.fn()} />
  </Profiler>;
  const { rerender, container } = render(panel);
  await screen.findByText('Old feedback');
  expect(screen.getByText('Continue')).toBeTruthy();
  expect(container.querySelector('.ds-slot--loading')).toBeTruthy();
  profile.currentUser = { id: 'b', name: 'Beta' };
  commits.length = 0;
  rerender(<Profiler {...panel.props}><StudentPanel onOpen={vi.fn()} /></Profiler>);
  expect(commits[0]).toContain('Beta');
  expect(commits.join()).not.toMatch(/Old|Continue/);
  await screen.findByText('Coins: 7');
  await act(async () => {
    pending.resolve(ok({ balance: 42 }));
    next.resolve(ok({ learners: [] }));
  });
  expect(screen.queryByText('Coins: 42')).toBeNull();
  expect(container.querySelector('.ds-slot--loading')).toBeNull();
});

it.each(['wallet', 'agendaPreview', 'periods', 'reportCard'])('retries a failed %s read', async method => {
  profile.currentUser = { id: 'a', name: 'Alpha' };
  const held = Promise.withResolvers();
  const read = vi.spyOn(api, method).mockReturnValueOnce(held.promise);
  if (method === 'wallet') read.mockResolvedValueOnce(ok({ balance: 5 }));
  render(<StudentPanel onOpen={vi.fn()} />);
  await screen.findByText('Old feedback');
  await act(async () => held.resolve({ ok: false, status: 503 }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  if (method === 'wallet') await screen.findByText('Coins: 5');
  expect(screen.queryByRole('alert')).toBeNull();
  read.mockRestore();
});
