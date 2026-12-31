import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { useLifelog } from '../../hooks/useLifelog.js';
import { LogWeekView } from './LogWeekView.jsx';

vi.mock('../../hooks/useLifelog.js', () => ({ useLifelog: vi.fn() }));

function week(days) {
  useLifelog.mockReturnValue({ data: { days }, loading: false });
  render(<MantineProvider><MemoryRouter><LogWeekView /></MemoryRouter></MantineProvider>);
}

describe('LogWeekView', () => {
  it('shows a human date with a labeled icon per source and keeps excerpts out of the link', () => {
    week({ '2026-07-13': {
      sources: { strava: [{}, {}], clickup: { total: 19 }, journalist: {}, local_tracker: {} },
      summaries: [{ source: 'clickup', text: 'PRIVATE TASK DETAILS' }],
    } });
    const row = screen.getByRole('link', { name: /Jul 13, 2026/ });
    expect(row).toHaveAttribute('href', '/life/log/2026-07-13');
    expect(row).not.toHaveTextContent(/\d{4}-\d{2}-\d{2}|PRIVATE TASK DETAILS/);
    for (const name of ['Workouts', 'Project tasks', 'Journal', 'Other activity']) {
      const badge = within(row).getByText(name).parentElement;
      expect(badge.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
    expect(within(row).getByText('2')).toBeVisible();
    expect(within(row).getByText('19')).toBeVisible();
    expect(row).toHaveTextContent('4 sources');
  });

  it('names activities consistently in badges and recorded days without exposing provider names or logos', () => {
    week({
      '2026-07-14': { sources: { todoist: { total: 6 }, clickup: { total: 2 }, gmail: { total: 4 }, lastfm: [{}] } },
      '2026-07-13': { sources: { github: [{}], reddit: [{}], strava: [{}], work: { total: 3 }, custom_vendor: [{}] } },
    });
    const table = screen.getByRole('table');
    const rows = screen.getAllByRole('link');
    for (const region of [table, ...rows]) {
      expect(region).not.toHaveTextContent(/todoist|clickup|gmail|last.?fm|github|reddit|strava|custom/i);
      expect(region.querySelector('svg[class*="icon-brand-"]')).toBeNull();
    }
    for (const [index, labels] of [
      ['To-do list', 'Project tasks', 'Email', 'Music log'],
      ['Code activity', 'Discussions', 'Workouts', 'Work activity', 'Other activity'],
    ].entries()) {
      for (const label of labels) {
        expect(within(rows[index]).getByText(label)).toBeVisible();
        expect(within(table).getByRole('rowheader', { name: label })).toBeVisible();
      }
    }
    for (const [name, total] of [['To-do list', '6'], ['Project tasks', '2'], ['Email', '4']]) {
      expect(within(rows[0]).getByText(name).parentElement).toHaveTextContent(total);
    }
  });

  it('compares sources in calendar order and distinguishes a missing day from a recorded zero', () => {
    week({
      '2026-07-14': { sources: { fitness: { steps: 0 }, calendar: [{}] } },
      '2026-07-13': { sources: {} },
    });
    const table = within(screen.getByRole('table', { name: 'Recorded days' }));
    expect(table.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Source', '13', '14']);
    const cells = within(table.getByRole('row', { name: /Fitness/ })).getAllByRole('cell');
    expect(cells[0]).toHaveAccessibleName('No record');
    expect(cells[1]).toHaveAccessibleName('Recorded');
    expect(screen.getAllByRole('link')[0]).toHaveAttribute('href', '/life/log/2026-07-14');
  });
});
