import React from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DateColumnHeader from './DateColumnHeader.jsx';
import {
  cardIn, cellAt, columnKeys, narrowScreen, renderPlanner, searchInput, stubCatalog, waitForTable,
} from './journeys/harness.jsx';
import { eveningSeries } from './journeys/fixtures.js';

vi.mock('../../../../../__capabilities/content-catalog/browser/admin/CapabilityWarning.jsx', () => ({
  CapabilityWarning: () => null,
}));

// The test runner loads @mantine/dates outside the aliased @mantine/core, so
// its calendar cannot find the provider here; a stand-in offers the same days.
vi.mock('@mantine/dates', () => ({
  DatePicker: ({ onChange, minDate, maxDate }) => {
    const days = [];
    for (let day = new Date(minDate); day <= maxDate; day.setDate(day.getDate() + 1)) {
      days.push(new Date(day));
    }
    return days.map((day) => (
      <button key={day.toDateString()} type="button" onClick={() => onChange(day)}>
        {day.toDateString()}
      </button>
    ));
  },
}));
vi.mock('@mantine/dates/styles.css', () => ({}));

const column = { key: '2026-01-11', heldOn: '2026-01-11', label: 'Sun, Jan 11', current: false };

function renderHeader(props = {}) {
  const onCommand = vi.fn();
  const onShowChanges = vi.fn();
  render(
    <MantineProvider env="test">
      <DateColumnHeader
        column={column}
        seriesTitle="Family Night"
        onCommand={onCommand}
        onShowChanges={onShowChanges}
        {...props}
      />
    </MantineProvider>,
  );
  return { onCommand, onShowChanges };
}

async function openMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'More for Sun, Jan 11' }));
}

beforeEach(() => {
  stubCatalog();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DateColumnHeader', () => {
  it('"No Family Night this week" skips the date', async () => {
    const { onCommand } = renderHeader();
    await openMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'No Family Night this week' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'skip-occurrence', date: '2026-01-11', skipped: true });
  });

  it('"Changes this week" asks for that date\'s changes', async () => {
    const { onShowChanges } = renderHeader();
    await openMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Changes this week' }));
    expect(onShowChanges).toHaveBeenCalledWith('2026-01-11');
  });

  it('"Hold on another day…" moves the date with a calendar, not a native date input', async () => {
    const { onCommand } = renderHeader();
    await openMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hold on another day…' }));
    expect(document.querySelector('input[type="date"]')).toBeNull();
    const monday = await screen.findByRole('button', { name: 'Mon Jan 12 2026' });
    fireEvent.click(monday);
    fireEvent.click(screen.getByRole('button', { name: /^Hold on / }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'move-occurrence', date: '2026-01-11', held_on: '2026-01-12' });
  });

  it('a skipped date is a strip that restores it', () => {
    const { onCommand } = renderHeader({ column: { ...column, skipped: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Restore Sun, Jan 11' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'skip-occurrence', date: '2026-01-11', skipped: false });
  });

  it('a cancelled bonus meeting\'s strip names its date', () => {
    renderHeader({ column: { key: 'x/2026-01-14', date: '2026-01-14', heldOn: '2026-01-14', label: 'Wed, Jan 14', bonus: true, skipped: true }, dateChanges: { restoreMeeting: vi.fn() } });
    expect(screen.getByText('Jan 14')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restore Wed, Jan 14' })).toBeTruthy();
  });

  it('a passed date has no menu', () => {
    renderHeader({ column: { ...column, readOnly: true } });
    expect(screen.queryByRole('button', { name: 'More for Sun, Jan 11' })).toBeNull();
  });

  it('at narrow width the stepper moves between dates', () => {
    const previous = vi.fn();
    renderHeader({ narrow: true, step: { previous, next: null } });
    fireEvent.click(screen.getByRole('button', { name: 'Earlier date' }));
    expect(previous).toHaveBeenCalled();
    // At the end it reads as unavailable but stays focusable, so focus is not dropped.
    const later = screen.getByRole('button', { name: 'Later date' });
    expect(later).toHaveAttribute('aria-disabled', 'true');
    expect(later).not.toBeDisabled();
  });
});

describe('the planner at narrow width', () => {
  it('shows one date, tonight, and steps to the next', async () => {
    narrowScreen();
    renderPlanner({ fixture: eveningSeries() });
    await waitForTable();
    expect(columnKeys()).toEqual(['2026-01-04']);
    expect(screen.getAllByTestId('column-heading')[0].textContent).toContain('Tonight');
    fireEvent.click(screen.getByRole('button', { name: 'Later date' }));
    await waitFor(() => expect(columnKeys()).toEqual(['2026-01-11']));
    fireEvent.click(await cardIn(cellAt('2026-01-11', 'Opening song')));
    await searchInput(cellAt('2026-01-11', 'Opening song'));
  });

  it('stepping closes a date menu or "another day" left open, so it never acts on the next date', async () => {
    narrowScreen();
    renderPlanner({ fixture: eveningSeries() });
    await waitForTable();
    fireEvent.click(screen.getByRole('button', { name: 'More for Tonight' }));
    expect(await screen.findByRole('menuitem', { name: 'Hold on another day…' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Later date', hidden: true }));
    await waitFor(() => expect(columnKeys()).toEqual(['2026-01-11']));
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Hold on another day…' })).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: /^More for / }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hold on another day…' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier date', hidden: true }));
    await waitFor(() => expect(columnKeys()).toEqual(['2026-01-04']));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
