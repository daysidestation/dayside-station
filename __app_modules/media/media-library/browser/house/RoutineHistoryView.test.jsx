// RQ-AUTO-05 (AUTO.4a): recent routine starts with outcome + plain reason,
// and routines flagged ahead of time.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { RoutineHistoryView } from "./RoutineHistoryView.jsx";
import { HouseApiError } from "./houseApi.js";

const wrap = (api) => render(<MantineProvider><RoutineHistoryView api={api} /></MantineProvider>);

describe('RoutineHistoryView', () => {
  it('lists each start with when, screen, what and outcome, and flags routines ahead of time', async () => {
    const api = {
      routineHistory: vi.fn(async () => ({ items: [
        { at: new Date().toISOString(), routine: { id: 'automation:k4', name: 'Kitchen Button 4: Slow TV' }, deviceId: 'fleet:livingroom-tv',
          screenName: 'Living Room TV', what: { key: 'queue', value: 'slow-tv' }, outcome: 'failed', reason: 'Living Room TV did not turn on' },
        { at: new Date().toISOString(), routine: { id: 'automation:k1', name: 'Kitchen Button 1' }, deviceId: 'fleet:livingroom-tv',
          screenName: 'Living Room TV', what: { key: 'queue', value: 'morning-program' }, outcome: 'started', played: { title: 'Bluey' } },
      ] })),
      routineFlags: vi.fn(async () => ({ items: [
        { routine: { id: 'automation:k1', name: 'Kitchen Button 1' }, deviceId: 'browser:x', screenName: 'Kitchen tablet', problem: 'unreachable', severity: 'warn', reason: "Kitchen tablet isn't open right now" },
        { routine: { id: 'automation:k2', name: 'Kitchen Button 2' }, deviceId: 'fleet:livingroom-tv', screenName: 'Living Room TV', problem: 'off', severity: 'info', reason: 'Living Room TV is off; the routine will turn it on' },
      ] })),
    };
    wrap(api);
    const runs = await screen.findAllByTestId('routine-run');
    expect(runs[0]).toHaveTextContent('Kitchen Button 4: Slow TV');
    expect(runs[0]).toHaveTextContent('Living Room TV — slow-tv');
    expect(within(runs[0]).getByTestId('routine-run-outcome')).toHaveTextContent('Failed: Living Room TV did not turn on');
    expect(within(runs[1]).getByTestId('routine-run-outcome')).toHaveTextContent('Played');
    expect(runs[1]).toHaveTextContent('Living Room TV — Bluey');
    // A flag is its reason, then the routines it applies to.
    const group = (id) => screen.getByTestId(`routine-flag-${id}`).closest('[data-testid="routine-flag-group"]');
    expect(group('automation:k1')).toHaveTextContent("Needs attention: Kitchen tablet isn't open right nowKitchen Button 1");
    expect(group('automation:k2')).toHaveTextContent('Living Room TV is off; the routine will turn it onKitchen Button 2');
  });

  it('says plainly when nothing ran, and when the history could not load', async () => {
    const api = { routineHistory: vi.fn(async () => ({ items: [] })), routineFlags: vi.fn(async () => ({ items: [] })) };
    const { unmount } = wrap(api);
    expect(await screen.findByTestId('routine-history-empty')).toBeInTheDocument();
    unmount();
    wrap({ routineHistory: vi.fn(async () => { throw new HouseApiError('down', { transient: true }); }), routineFlags: vi.fn(async () => ({ items: [] })) });
    const failed = await screen.findByTestId('routine-history-error');
    expect(failed).toHaveTextContent('Couldn’t load the latest starts');
    expect(within(failed).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(failed.querySelectorAll('.routines-run')).toHaveLength(10);
    expect(document.querySelector('.routines-summary')).not.toBeNull();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    expect(screen.queryByTestId('routine-history-empty')).toBeNull();
  });

  it('holds the shape of the starts while they are read, and room for flags only after a visit that had some', () => {
    const waits = { routineHistory: vi.fn(() => new Promise(() => {})), routineFlags: vi.fn(() => new Promise(() => {})) };
    localStorage.removeItem('media.routines.flags');
    const { container, unmount } = wrap(waits);
    expect(container.querySelectorAll('.routines-run')).toHaveLength(10);
    expect(container.querySelector('.routines-flags')).toBeNull();
    unmount();
    localStorage.setItem('media.routines.flags', '1');
    expect(wrap(waits).container.querySelector('.routines-flags')).not.toBeNull();
    localStorage.removeItem('media.routines.flags');
  });

  it('shows the ten most recent starts; older ones under More', async () => {
    const items = Array.from({ length: 14 }, (_, i) => ({
      at: new Date(Date.now() - i * 60_000).toISOString(), routine: { id: `automation:r${i}`, name: `Routine ${i}` },
      deviceId: 'fleet:livingroom-tv', screenName: 'Living Room TV', outcome: 'started',
    }));
    wrap({ routineHistory: vi.fn(async () => ({ items })), routineFlags: vi.fn(async () => ({ items: [] })) });
    expect(await screen.findAllByTestId('routine-run')).toHaveLength(10);
    expect(screen.getByTestId('routine-history-more')).toHaveTextContent('More (4)');
    fireEvent.click(screen.getByTestId('routine-history-more'));
    expect(screen.getAllByTestId('routine-run')).toHaveLength(14);
  });

  it('names a routine once for its run of starts, and gives a shared play to the last start only', async () => {
    const play = { contentId: 'plex:1', title: 'Sermon', startedAt: new Date(Date.now() - 50_000).toISOString() };
    const run = (secondsAgo, id, played) => ({
      at: new Date(Date.now() - secondsAgo * 1000).toISOString(), routine: { id, name: id }, deviceId: 'fleet:livingroom-tv',
      screenName: 'Living Room TV', what: { key: 'queue', value: `${id}-queue` }, outcome: 'started', played,
    });
    wrap({
      routineHistory: vi.fn(async () => ({ items: [run(55, 'Button 1', play), run(60, 'Button 3', play), run(3600, 'Button 3', null)] })),
      routineFlags: vi.fn(async () => ({ items: [] })),
    });
    const runs = await screen.findAllByTestId('routine-run');
    expect(runs[0]).toHaveTextContent('Living Room TV — Sermon');
    expect(runs[1]).toHaveTextContent('Living Room TV — Button 3-queue');
    expect(within(runs[1]).getByTestId('routine-run-outcome')).toHaveTextContent('Replaced by the next start');
    expect(runs.map((row) => row.hasAttribute('data-repeat'))).toEqual([false, false, true]);
    expect(screen.getByTestId('routine-summary')).toHaveTextContent('Button 32 starts');
  });
});

it.each([[401, 'Sign in to see the latest starts', 'Sign in'], [403, 'This browser can’t see the latest starts', null]])('a history refused with %i says so and has no Retry', async (status, words, action) => {
  wrap({ routineHistory: vi.fn(async () => { throw new HouseApiError('refused', { status }); }), routineFlags: vi.fn(async () => ({ items: [] })) });
  expect(await screen.findByRole('alert')).toHaveTextContent(words + (action ?? ''));
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});
