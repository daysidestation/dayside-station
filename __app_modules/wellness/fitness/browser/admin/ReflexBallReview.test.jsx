import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: (...args) => h.api(...args) }));
import ReflexBallReview from './ReflexBallReview.jsx';

const row = { run_id: 'rb-x', user_id: 'player-a', streak: 40, started_at: '2026-12-17T18:00:00.000Z', flags: ['rhythm', 'force'], reasons: ['rhythm too regular: interval CV 0.003 < 0.1', 'force too smooth: residual CV 0.001 < 0.05 (trend -0.03/punch)'] };

const best = { run_id: 'rb-best', user_id: 'player-b', streak: 77, started_at: '2026-12-16T18:00:00.000Z', status: null, suspect: false };

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation(async (path, data, method) => {
    if (path.endsWith('/review') && !method) return { runs: [row], bests: [best] };
    if (path.endsWith('/rb-x/verify')) return { record: { verification: { status: 'verified' } } };
    return {};
  });
});

describe('Reflex Ball review (admin)', () => {
  it('lists unverified runs with their reasons and verifies one', async () => {
    render(<MantineProvider><ReflexBallReview /></MantineProvider>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const line = screen.getByRole('row', { name: /player-a/ });
    expect(line.textContent).toContain('40');
    expect(line.textContent).toContain('rhythm too regular');
    h.api.mockImplementation(async (path, data, method) => (method === 'POST' ? { record: { verification: { status: 'verified' } } } : { runs: [], bests: [] }));
    await act(async () => { fireEvent.click(within(line).getByRole('button', { name: 'Verify' })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(h.api).toHaveBeenCalledWith('api/v1/fitness/reflex-ball/review/rb-x/verify', {}, 'POST');
    expect(screen.getByText('No runs waiting for a check.')).toBeTruthy();
  });

  it('lists each player\'s best and voids one (a best a grown-up knows is wrong)', async () => {
    render(<MantineProvider><ReflexBallReview /></MantineProvider>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const line = screen.getByRole('row', { name: /player-b/ });
    expect(line.textContent).toContain('77');
    h.api.mockImplementation(async (path, data, method) => (method === 'POST' ? { record: { verification: { status: 'void' } } } : { runs: [row], bests: [] }));
    await act(async () => { fireEvent.click(within(line).getByRole('button', { name: 'Void' })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(h.api).toHaveBeenCalledWith('api/v1/fitness/reflex-ball/review/rb-best/void', {}, 'POST');
    expect(screen.queryByRole('row', { name: /player-b/ })).toBeNull();
  });

  it('voids a held-back run instead of verifying it', async () => {
    render(<MantineProvider><ReflexBallReview /></MantineProvider>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const line = screen.getByRole('row', { name: /player-a/ });
    await act(async () => { fireEvent.click(within(line).getByRole('button', { name: 'Void' })); });
    expect(h.api).toHaveBeenCalledWith('api/v1/fitness/reflex-ball/review/rb-x/void', {}, 'POST');
  });
});
