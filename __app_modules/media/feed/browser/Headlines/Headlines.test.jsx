import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { buildHeadlineGrid } from "./buildHeadlineGrid.js";
import Headlines from "./Headlines.jsx";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => apiMock(...args) }));
vi.mock("../FeedWorkspaceContext.jsx", () => {
  const workspace = { getLastVisit: () => null, markVisited: () => {}, mutateItems: () => Promise.resolve(), applyPendingMutations: items => items };
  return { useFeedWorkspace: () => workspace };
});
vi.mock("../feedToasts.jsx", () => ({ showFeedToast: vi.fn() }));

const edition = {
  grid: { rows: ['1'], cols: ['center'] },
  sources: { daily: { label: 'Daily News', siteUrl: 'https://daily.example', row: 0, col: 0, items: [{ id: 'a', title: 'A headline', link: 'https://daily.example/a' }] } },
  briefing: [],
};
const renderHeadlines = (path = '/feed/headlines/local') => render(<MemoryRouter initialEntries={[path]}><Headlines pageId="local" /></MemoryRouter>);

describe('Headlines states', () => {
  beforeEach(() => { apiMock.mockReset(); });

  test('a first read shows the shared loading state as a status', () => {
    apiMock.mockReturnValue(new Promise(() => {}));
    renderHeadlines();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Loading headlines…');
    expect(status).toHaveClass('ds-state--loading');
  });

  test('a failed read with nothing to show is an error state with Retry', async () => {
    apiMock.mockRejectedValueOnce(new Error('offline')).mockReturnValue(new Promise(() => {}));
    renderHeadlines();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveClass('ds-state--error');
    expect(alert).toHaveTextContent('This edition could not be refreshed.');
    expect(screen.queryByRole('region', { name: 'Outlet matrix' })).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(screen.getByRole('region', { name: 'Headlines' })).toHaveFocus();
    expect(apiMock).toHaveBeenCalledTimes(2);
  });

  test('a partial refresh is one warning note above the matrix, and the view switch stays two pressed-state buttons', async () => {
    apiMock.mockImplementation((url, body, method) => Promise.resolve(method === 'POST' ? { harvested: 2, errors: 1 } : { ...edition, configWarnings: ['x'] }));
    renderHeadlines();
    const refresh = await screen.findByRole('button', { name: 'Refresh all' });
    expect(refresh).toHaveClass('ds-touch--secondary');
    expect(screen.getByRole('button', { name: 'Outlets' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Briefing' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(refresh);
    const note = await screen.findByText(/1 of 2 sources could not refresh\./);
    expect(note.closest('.ds-callout')).toHaveAttribute('role', 'status');
    expect(note).toHaveTextContent('1 source placement need configuration attention.');
    expect(document.querySelectorAll('.ds-callout')).toHaveLength(1);
  });

  test('an edition with no stories says so in Briefing', async () => {
    apiMock.mockResolvedValue(edition);
    renderHeadlines('/feed/headlines/local?view=briefing');
    expect(await screen.findByText('No headlines are available for this edition.')).toHaveClass('ds-state__title');
  });
});

describe('buildHeadlineGrid', () => {
  test('uses explicit zero-based placement independently of row and column labels', () => {
    const grid = buildHeadlineGrid({
      first: { label: 'First', row: 0, col: 1 },
      second: { label: 'Second', row: 1, col: 0 },
    }, ['lead', 'briefs'], ['left', 'right']);

    expect(grid[0][1]).toMatchObject({ id: 'first', gridRow: 'lead', gridCol: 'right' });
    expect(grid[1][0]).toMatchObject({ id: 'second', gridRow: 'briefs', gridCol: 'left' });
    expect(grid[0][0]).toBeNull();
  });
});
