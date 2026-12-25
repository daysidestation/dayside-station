import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ choreDone: vi.fn() }));
vi.mock('../../market/marketApi.js', () => ({ marketApi: api }));

import Home from './Home.jsx';
import { WAITING_POLL_MS } from './Jobs.jsx';

const job = (over = {}) => ({ id: 'set-table', title: 'Set the table', coins: 2, day: '2026-11-28', needsApproval: true, state: 'to-do', paid: null, note: null, ...over });
const bank = (items, over = {}) => ({
  person: 'kid1', currencies: { silver: { name: 'Silver' } }, balances: { silver: 5 }, products: {}, catalogue: [], features: {}, approvalsWaiting: [], history: [],
  ...(items ? { chores: { mode: 'live', day: '2026-11-28', items } } : {}), ...over,
});
const show = (b, onChanged = vi.fn()) => { render(<Home bank={b} onGo={() => {}} screenLabel={(x) => x} onChanged={onChanged} />); return onChanged; };

beforeEach(() => { api.choreDone.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('today\'s jobs on Home', () => {
  it('a home without jobs shows nothing about them', () => {
    show(bank(null));
    expect(screen.queryByLabelText("Today's jobs")).toBeNull();
    expect(document.querySelector('.has-jobs')).toBeNull();
  });

  it('marks a job done once and asks for the new state', async () => {
    let answer; api.choreDone.mockReturnValue(new Promise((r) => { answer = r; }));
    const changed = show(bank([job()]));
    const button = screen.getByRole('button', { name: 'Set the table: I did it' });
    fireEvent.click(button); fireEvent.click(button);
    expect(api.choreDone.mock.calls).toEqual([['kid1', 'set-table', '2026-11-28']]);
    await act(async () => answer({ ok: true, value: { state: 'waiting' } }));
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('says what became of each job; only an open one can be marked', () => {
    show(bank([job({ state: 'waiting' }), job({ id: 'b', state: 'approved', paid: 2 }), job({ id: 'c', title: 'Dishes', state: 'sent-back', note: 'Forks too' }), job({ id: 'd', title: 'Yard', state: 'waiting', day: '2026-11-27' })],
      { approvalsWaiting: [{ id: 'x', kind: 'chore' }] }));
    expect(screen.getAllByText('Waiting for a grown-up')).toHaveLength(2);
    expect(screen.getByText('Done and paid')).toBeInTheDocument();
    expect(screen.getByText('Not yet: Forks too')).toBeInTheDocument();
    expect(screen.getByText('From Friday')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /I did it/ })).toHaveLength(1);
    expect(screen.queryByText(/say yes/)).toBeNull();
  });

  it('says plainly that practice pays nothing', () => {
    show(bank(null, { chores: { mode: 'dry-run', day: '2026-11-28', items: [job({ state: 'approved', paid: 0 })] } }));
    expect(screen.getByText('Practice only: jobs do not pay coins yet.')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.queryByText(/paid$/)).toBeNull();
  });

  it('shows why a job could not be marked', async () => {
    api.choreDone.mockResolvedValue({ ok: false, code: 'NOT_TODAY', message: 'A new day has started. Look at your jobs again.' });
    const changed = show(bank([job()]));
    fireEvent.click(screen.getByRole('button', { name: /I did it/ }));
    expect(await screen.findByText(/A new day has started/)).toBeInTheDocument();
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it('looks for the answer while a job waits, and only then', () => {
    vi.useFakeTimers();
    const waiting = show(bank([job({ state: 'waiting' })]));
    vi.advanceTimersByTime(WAITING_POLL_MS * 2);
    expect(waiting).toHaveBeenCalledTimes(2);
    cleanup();
    const open = show(bank([job()]));
    vi.advanceTimersByTime(WAITING_POLL_MS * 2);
    expect(open).not.toHaveBeenCalled();
  });
});
