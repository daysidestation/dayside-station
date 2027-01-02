import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

let browseState;
const loadMore = vi.fn();
vi.mock("./useListBrowse.js", () => ({
  useListBrowse: () => ({ ...browseState, loadMore }),
}));

const push = vi.fn();
const replace = vi.fn();
const pop = vi.fn();
vi.mock("../shell/NavProvider.jsx", () => ({
  useNav: () => ({ view: 'catalog', params: { path: 'plex/season-2' }, push, replace, pop, depth: 3, backDestination: 'Catalog' }),
}));
vi.mock("../search/useContentDispatch.js", () => ({
  useContentDispatch: () => ({
    dispatchLeafVerb: vi.fn(), playContainerAsQueue: vi.fn(), addContainerToQueue: vi.fn(),
  }),
}));
vi.mock("../household/useHouseholdResultActions.js", () => ({
  useHouseholdResultActions: () => ({ extraActions: () => [], runHousehold: () => false }),
}));
vi.mock("../../../../../frontend/src/lib/logging/Logger.js", () => {
  const getLogger = () => ({ child: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn() }) });
  return { default: getLogger, getLogger };
});
vi.mock("../fleet/useFleetContext.js", () => ({ useFleetContext: () => ({ devices: [] }) }));
vi.mock("@/lib/ui/dismiss/useDismissLayer.js", () => ({ useDismissLayer: () => {} }));
vi.mock("../cast/DispatchTargetPicker.jsx", () => ({ DispatchTargetPicker: () => null }));

import { BrowseView } from "./BrowseView.jsx";
import { CastTargetProvider } from "../cast/CastTargetProvider.jsx";

function browseElement(props = {}) {
  return (
    <MantineProvider>
      <CastTargetProvider>
        <div data-testid="scroll-host" style={{ overflowY: 'auto', height: 200 }}>
          <BrowseView
            path="plex/season-2"
            label="Season 2"
            breadcrumbs={[
              { path: 'plex/tv', label: 'TV' },
              { path: 'plex/bluey', label: 'Bluey' },
            ]}
            {...props}
          />
        </div>
      </CastTargetProvider>
    </MantineProvider>
  );
}

function renderBrowse(props) {
  return render(browseElement(props));
}

beforeEach(() => {
  browseState = {
    items: [
      { id: 'plex:e10', title: 'Episode 10', type: 'episode', itemType: 'item', index: 10 },
      { id: 'plex:e2', title: 'Episode 2', type: 'episode', itemType: 'item', index: 2, thumbnail: '/two.jpg' },
      { id: 'plex:e1', title: 'Episode 1', type: 'episode', itemType: 'item', index: 1 },
    ],
    total: 6,
    loading: false,
    loadingMore: false,
    error: null,
  };
  loadMore.mockReset();
  push.mockReset();
  replace.mockReset();
  pop.mockReset();
  localStorage.clear();
});

describe('BrowseView lifecycle', () => {
  it('renders every breadcrumb parent and can jump to either one', () => {
    renderBrowse();

    expect(screen.getByRole('button', { name: 'TV' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Bluey' })).toBeVisible();
    expect(screen.getByTestId('browse-crumb-current')).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: 'TV' }));
    expect(replace).toHaveBeenCalledWith('catalog', expect.objectContaining({ path: 'plex/tv', label: 'TV' }));
  });

  it('shows parts in natural order with a picture or placeholder, title, and kind', () => {
    renderBrowse();

    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual(expect.arrayContaining([
      expect.stringContaining('Episode 1'), expect.stringContaining('Episode 2'), expect.stringContaining('Episode 10'),
    ]));
    expect(screen.getAllByText('Episode').length).toBeGreaterThanOrEqual(3);
    expect(within(rows.find((row) => row.textContent.includes('Episode 2'))).getByRole('button', { name: /^Episode 2/ }).querySelector('img')).toHaveAttribute('src', '/two.jpg');
    // Artless rows lead with an icon, never a letter tile.
    expect(document.querySelectorAll('.art-frame__sign svg').length).toBeGreaterThanOrEqual(2);
    const titles = screen.getAllByText(/Episode (1|2|10)$/).map((node) => node.textContent);
    expect(titles).toEqual(['Episode 1', 'Episode 2', 'Episode 10']);
  });

  it('loads a visible continuation and retires the observer when retry is required', () => {
    let callback;
    const observe = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb) { callback = cb; }
      observe = observe;
      disconnect() {}
    });

    try {
      const { rerender } = renderBrowse();
      expect(screen.queryByRole('button', { name: /Load more/ })).toBeNull();
      expect(observe).toHaveBeenCalledWith(screen.getByTestId('browse-page-sentinel'));
      const previousObserver = callback;
      act(() => previousObserver([{ isIntersecting: true }]));
      expect(loadMore).toHaveBeenCalledTimes(1);

      browseState.appendError = new Error('The next page failed');
      rerender(browseElement());
      expect(screen.queryByTestId('browse-page-sentinel')).toBeNull();
      act(() => previousObserver([{ isIntersecting: true }]));
      expect(loadMore).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(loadMore).toHaveBeenCalledTimes(2);

      browseState.appendError = Object.assign(new Error('no'), { status: 403 });
      rerender(browseElement());
      expect(screen.getByRole('alert')).toHaveTextContent(/^This browser can’t see more titles$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not reset the current scroll when an automatic page appends rows', () => {
    const { rerender } = renderBrowse();
    const host = screen.getByTestId('scroll-host');
    Object.defineProperty(host, 'scrollTop', { configurable: true, writable: true, value: 88 });
    browseState.items = [
      ...browseState.items,
      { id: 'plex:e11', title: 'Episode 11', type: 'episode', itemType: 'item', index: 11 },
    ];

    rerender(
      <MantineProvider>
        <CastTargetProvider>
          <div data-testid="scroll-host" style={{ overflowY: 'auto', height: 200 }}>
            <BrowseView path="plex/season-2" label="Season 2" breadcrumbs={[
              { path: 'plex/tv', label: 'TV' },
              { path: 'plex/bluey', label: 'Bluey' },
            ]} />
          </div>
        </CastTargetProvider>
      </MantineProvider>,
    );

    expect(screen.getByTestId('scroll-host').scrollTop).toBe(88);
  });

  it('a source nobody has says so; a failed read keeps its Retry', () => {
    browseState = { ...browseState, items: [], total: 0, error: Object.assign(new Error('HTTP 404'), { status: 404 }) };
    const { unmount } = renderBrowse();
    expect(screen.getByTestId('not-found')).toBeInTheDocument();
    unmount();
    browseState = { ...browseState, error: Object.assign(new Error('HTTP 503'), { status: 503 }) };
    renderBrowse();
    expect(screen.queryByTestId('not-found')).toBeNull();
    expect(screen.getByTestId('browse-view-error')).toBeInTheDocument();
  });

  it('stores path, scrollTop, and focusedId before drilling and restores them on return', () => {
    browseState.items = [{ id: 'plex:s3', title: 'Season 3', type: 'season', itemType: 'container' }];
    const { unmount } = renderBrowse();
    const host = screen.getByTestId('scroll-host');
    Object.defineProperty(host, 'scrollTop', { configurable: true, writable: true, value: 137 });
    const row = screen.getByTestId('browse-open-plex:s3');
    row.focus();
    fireEvent.click(row);

    expect(push).toHaveBeenCalledWith(
      'catalog',
      expect.objectContaining({ path: 'plex/s3', label: 'Season 3' }),
      expect.objectContaining({ currentPatch: { path: 'plex/season-2', scrollTop: 137, focusedId: 'plex:s3', loadedCount: 1 } }),
    );

    unmount();
    browseState.items = [
      { id: 'plex:e2', title: 'Episode 2', type: 'episode', itemType: 'item', index: 2, thumbnail: '/two.jpg' },
    ];
    renderBrowse({ scrollTop: 137, focusedId: 'plex:e2' });
    expect(screen.getByTestId('scroll-host').scrollTop).toBe(137);
    expect(screen.getByTestId('browse-open-plex:e2')).toHaveFocus();
  });
});
