import { cleanup, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

const jobs = [
  { id: 'tidy', name: 'Tidy up', schedule: '20 2 * * *', enabled: false, runtime: null },
  { id: 'count', name: 'Count things', schedule: '30 2 * * *', runtime: null },
];
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: async (path) => (/jobs$/.test(path) ? jobs : jobs.find((job) => path.endsWith(job.id))) }));
const { default: SchedulerIndex } = await import('./SchedulerIndex.jsx');
const { default: JobDetail } = await import('./JobDetail.jsx');
const show = (at) => render(<MantineProvider env="test"><MemoryRouter initialEntries={[at]}><Routes>
  <Route path="/" element={<SchedulerIndex />} /><Route path="/:jobId" element={<JobDetail />} />
</Routes></MemoryRouter></MantineProvider>);
afterEach(cleanup);

it('marks a job that is off in the list, and no other', async () => {
  show('/');
  const row = async (name) => (await screen.findByRole('link', { name })).closest('tr');
  expect(within(await row('Tidy up')).getByText('Off')).toBeTruthy();
  expect(within(await row('Count things')).queryByText('Off')).toBeNull();
});

it('says on its own page that the schedule does not start it', async () => {
  show('/tidy');
  expect(await screen.findByText(/This job is off/)).toBeTruthy();
  cleanup();
  show('/count');
  await screen.findByText('Count things');
  expect(screen.queryByText(/This job is off/)).toBeNull();
});
