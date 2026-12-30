import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

// The component's actual data hook is `useLifelog` (unified hook), returning
// { data, loading, error, refetch } — not a per-scope `useLifelogWeek`.
vi.mock("../../hooks/useLifelog.js", () => ({
  useLifelog: () => ({
    loading: false,
    error: null,
    refetch: vi.fn(),
    data: { days: { '2026-07-13': { sources: { steps: {} } } } },
  }),
}));

import { LogWeekView } from "./LogWeekView.jsx";

const wrap = (ui) => render(<MantineProvider><MemoryRouter>{ui}</MemoryRouter></MantineProvider>);
beforeEach(() => {});

describe('LogWeekView', () => {
  it('shows a human date, not a raw ISO string', () => {
    wrap(<LogWeekView />);
    // The per-day card date must not contain a raw ISO date.
    expect(document.querySelector('.life-day-link').textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});
