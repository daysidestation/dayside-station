import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AssignmentList } from './Enrollment.jsx';

const events = vi.hoisted(() => []);
vi.mock('#frontend/lib/ui/createAppLogger.js', async importOriginal => {
  const original = await importOriginal();
  return { ...original, createAppLogger(app) {
    const log = original.createAppLogger(app);
    return { ...log, info(event, data) {
      if (event === 'ui.loading.complete') events.push(data);
      log.info(event, data);
    } };
  } };
});

it('discards late assignments across learners and records empty separately from failure', async () => {
  const old = Promise.withResolvers();
  const latest = Promise.withResolvers();
  const api = { assignments: vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
    .mockResolvedValueOnce({ participantId: 'second', assignments: [] }) };
  const view = participantId => <MemoryRouter><AssignmentList participantId={participantId} api={api} /></MemoryRouter>;
  const { rerender } = render(view('first'));
  rerender(view('second'));
  await act(async () => old.resolve({ participantId: 'first', assignments: [{ title: 'Old work' }] }));
  expect(screen.queryByText(/Old work/)).toBeNull();
  expect(screen.getByLabelText('Loading Assignments')).toBeTruthy();
  await act(async () => latest.reject(new Error('offline')));
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await act(async () => {});
  expect(screen.queryByLabelText('Loading Assignments')).toBeNull();
  expect(events.filter(e => e.componentId === 'Enrollment.AssignmentList').map(e => e.outcome))
    .toEqual(['cancelled', 'failed', 'empty']);
});
