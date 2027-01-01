import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SessionHistory from './SessionHistory.jsx';

const { info } = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock('#frontend/lib/ui/createAppLogger.js', () => ({
  createAppLogger: () => ({ info, child: () => ({ info }) }),
}));
const api = {
  roster: async () => [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }],
  curriculumUnits: async () => ({ units: [] }),
  learnerSessions: vi.fn(),
  sessionEvents: vi.fn(async () => ({ events: [] })),
};
vi.mock('../runtime/useSchoolFeatureApi.js', () => ({ useSchoolAdminApi: () => api }));

const history = unitId => ({ sessions: [{ sessionId: unitId + '-session', unitId }] });

it('retains history on a failed refresh and ignores old events after changing learners', async () => {
  const events = Promise.withResolvers();
  api.learnerSessions.mockResolvedValueOnce(history('Known')).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(history('Late')).mockResolvedValueOnce(history('Current'));
  const { container } = render(<SessionHistory />);
  expect(container.querySelector('.ds-slot--loading')).toBeTruthy();
  await screen.findByText('Known');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByText('Known')).toBeTruthy();
  api.sessionEvents.mockReturnValueOnce(events.promise);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await act(async () => {});
  expect(api.sessionEvents).toHaveBeenCalledWith('Late-session');
  fireEvent.click(screen.getByPlaceholderText('Choose a learner'));
  fireEvent.click(await screen.findByText('Beta'));
  expect(screen.queryByText('Known')).toBeNull();
  await screen.findByText('Current');
  await act(async () => events.resolve({ events: [] }));
  expect(screen.queryByText('Late')).toBeNull();
  expect(screen.getByText('Current')).toBeTruthy();
});

it('keeps a verified score when that session log fails and retries to a confirmed empty history', async () => {
  info.mockClear();
  api.learnerSessions.mockResolvedValueOnce(history('Known')).mockResolvedValueOnce(history('Known'))
    .mockResolvedValueOnce({ sessions: [] });
  api.sessionEvents.mockResolvedValueOnce({ events: [{ type: 'graded', percent: 93 }] })
    .mockRejectedValueOnce(new Error('offline'));
  render(<SessionHistory />);
  await screen.findByText('Score 93%');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('Some session logs would not load');
  expect(info).toHaveBeenCalledWith('ui.loading.complete', expect.objectContaining({
    componentId: 'SessionHistory', regionId: 'content', waitType: 'refresh', outcome: 'failed',
  }));
  expect(screen.getByText('Score 93%')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Alpha has not started anything yet.');
  expect(screen.queryByText('Score 93%')).toBeNull();
});

it('retries unavailable lesson titles without discarding the session', async () => {
  const held = Promise.withResolvers();
  vi.spyOn(api, 'curriculumUnits').mockReturnValueOnce(held.promise)
    .mockResolvedValueOnce({ units: [{ unitId: 'Unit', title: 'Fractions' }] });
  api.learnerSessions.mockResolvedValueOnce(history('Unit'));
  render(<SessionHistory />);
  await screen.findByText('Attempt 1');
  await act(async () => held.reject(new Error('offline')));
  expect(screen.getByText('Unit')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Fractions');
  expect(screen.getByText('Attempt 1')).toBeVisible();
});
