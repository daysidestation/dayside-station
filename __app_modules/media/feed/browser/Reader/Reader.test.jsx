import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import FeedPlayerSheet from '../players/FeedPlayerSheet.jsx';
import { FeedPlayerProvider } from '../players/FeedPlayerContext.jsx';
import Reader from "./Reader.jsx";
import { listOfflineEditions } from '../offline/feedOfflineStore.js';

const { apiMock, workspaceMock } = vi.hoisted(() => ({
  apiMock: vi.fn(),
  workspaceMock: {
    getSnapshot: () => null,
    refreshSummary: vi.fn(),
    setSourcePreference: vi.fn().mockResolvedValue({}),
    setSnapshot: vi.fn(),
    getLastVisit: () => null,
    markVisited: vi.fn(),
    mutateItems: vi.fn().mockResolvedValue({ items: [] }),
    applyPendingMutations: items => items,
    checkpoints: {},
  },
}));
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => apiMock(...args) }));
vi.mock("../FeedWorkspaceContext.jsx", () => ({
  useFeedWorkspace: () => workspaceMock,
}));
vi.mock("../Scroll/hooks/useVirtualFeedWindow.js", () => ({
  useVirtualFeedWindow: (_ref, rows) => ({ items: rows, paddingTop: 0, paddingBottom: 0, measureRef: () => () => {} }),
}));

vi.mock('../offline/feedOfflineStore.js', async importOriginal => ({
  ...await importOriginal(),
  listOfflineEditions: vi.fn(),
}));

function mountReader(query = '') {
  return render(<MemoryRouter initialEntries={[`/feed/reader${query}`]}><Routes><Route path="/feed/reader" element={<Reader />} /></Routes></MemoryRouter>);
}

function article(id) {
  return { id, stateKey: id, title: id, published: '2026-07-01T12:00:00Z', state: { isSaved: true } };
}

// f979c2aae0 shows the subscriptions sidebar and its opener only in the All view, so
// the subscriptions-drawer tests run there with a stream that holds one article.
function allViewWithOneArticle() {
  apiMock.mockImplementation(path => {
    if (path === '/api/v1/feed/reader/feeds') return Promise.resolve([]);
    if (path.startsWith('/api/v1/feed/reader/stream')) return Promise.resolve({
      items: [{ id: 'old-saved', stateKey: 'old-saved', title: 'Saved from last month', summary: 'Durable history result', url: 'https://example.test/saved', publishedAt: '2026-07-01T12:00:00Z', sourceInfo: { label: 'World', type: 'freshrss' }, origins: ['reader'], state: { isRead: true, isSaved: true, isArchived: false } }],
      nextCursor: null,
    });
    return Promise.resolve({ annotations: [] });
  });
}

function observeSentinel() {
  let callback;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(onIntersect) { this.onIntersect = onIntersect; }
    observe() { callback = this.onIntersect; }
    disconnect() { callback = null; }
  });
  return async ({ ifObserved = false } = {}) => {
    if (!ifObserved) await waitFor(() => expect(callback).toBeTypeOf('function'));
    act(() => { callback?.([{ isIntersecting: true }]); });
  };
}

afterEach(() => {
  delete workspaceMock.checkpoints.reader;
  delete workspaceMock.sourcePreferences;
  workspaceMock.getSnapshot = () => null;
  delete workspaceMock.itemSyncRevision;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Reader history views', () => {
  beforeEach(() => {
    apiMock.mockReset().mockImplementation(path => {
      if (path === '/api/v1/feed/reader/feeds') return Promise.resolve([]);
      if (path.startsWith('/api/v1/feed/search?')) return Promise.resolve({
        items: [{ id: 'old-saved', stateKey: 'old-saved', title: 'Saved from last month', summary: 'Durable history result', url: 'https://example.test/saved', publishedAt: '2026-07-01T12:00:00Z', sourceInfo: { label: 'World', type: 'freshrss' }, origins: ['reader'], state: { isRead: true, isSaved: true, isArchived: false } }],
        nextCursor: null,
      });
      if (path.startsWith('/api/v1/feed/reader/stream')) return Promise.reject(new Error('state views must not use the recent stream'));
      return Promise.resolve({ annotations: [] });
    });
  });

  test('opens daily Unread and links to the complete All stream', async () => {
    mountReader();
    const all = await screen.findByRole('link', { name: 'View all articles' });
    expect(all).toHaveAttribute('href', '/feed/reader?view=all');
    expect(screen.getByText('You’re caught up for today')).toBeInTheDocument();
    expect(apiMock).toHaveBeenCalledWith('/api/v1/feed/search?state=unread&mode=reader&limit=100&daily=1', {}, 'GET', expect.anything());
    expect(workspaceMock.refreshSummary).toHaveBeenCalled();
    allViewWithOneArticle();
    fireEvent.click(all);
    expect(await screen.findByText('Saved from last month')).toBeInTheDocument();
  });

  test('a source URL without a view includes archived items and identifies the source', async () => {
    apiMock.mockImplementation(async path => path.includes('/feeds') ? [{ id: 'science', title: 'Science' }]
      : { items: [{ ...article('Older story'), state: { isArchived: true } }] });
    mountReader('?feeds=science');
    expect(await screen.findByText('Older story')).toBeInTheDocument();
    expect(screen.getByText('Science', { selector: '.reader-source' })).toBeInTheDocument();
    expect(apiMock.mock.calls.some(([path]) => path.includes('feeds=science'))).toBe(true);
  });

  test('waits for import completion before reporting an empty day', async () => {
    let reads = 0;
    apiMock.mockImplementation(async path => path.includes('/feeds') ? [] : ++reads === 1
      ? { items: [], coverage: { status: 'running' } }
      : { items: [article('Imported')], coverage: { status: 'complete' } });
    mountReader();
    await screen.findByText('Updating articles…');
    expect(screen.queryByText('You’re caught up for today')).toBeNull();
    expect(await screen.findByText('Imported', {}, { timeout: 3500 })).toBeInTheDocument();
    expect(screen.getByText('Today’s picks')).toBeInTheDocument();
  });

  test.each(['saved', 'archived'])('does not skip a story after removing the last %s item', async view => {
    const intersect = observeSentinel();
    const flag = view === 'saved' ? 'isSaved' : 'isArchived';
    let removed = false;
    apiMock.mockImplementation(async path => {
      if (path.includes('/feeds')) return [];
      if (!path.includes('/search?') || path.includes('cursor=')) return { items: [] };
      const item = article(removed ? 'Next story' : 'First story');
      return { items: [{ ...item, state: { isRead: true, [flag]: true } }], nextCursor: removed ? null : 'MQ' };
    });
    workspaceMock.mutateItems.mockImplementationOnce(async ([item], action, { onApply }) => {
      removed = true;
      onApply([{ ...item, state: { ...item.state, [flag]: false } }]);
    });
    mountReader('?view=' + view);
    fireEvent.click(await screen.findByText('First story'));
    fireEvent.click(screen.getByRole('button', { name: view === 'saved' ? 'Saved' : 'Restore' }));
    await intersect();
    expect(await screen.findByText('Next story')).toBeInTheDocument();
  });

  test('keeps the selected lead ahead of newer picks without promoting a replacement', async () => {
    apiMock.mockImplementation(async path => path.includes('/feeds') ? [] : {
      daily: { leadId: 'Lead' },
      items: [{ ...article('Lead'), published: '2026-01-01', content: 'Body' }, article('Other')],
    });
    workspaceMock.mutateItems.mockImplementationOnce(async ([item], action, { onApply }) => {
      onApply([{ ...item, state: { ...item.state, isRead: true } }]);
    });
    mountReader();
    expect((await screen.findByText('Today’s lead')).closest('button')).toHaveTextContent('Lead');
    expect(document.querySelector('.article-title')).toHaveTextContent('Lead');
    fireEvent.click(screen.getByText('Lead'));
    fireEvent.click(screen.getByText('Lead'));
    expect(screen.queryByText('Today’s lead')).toBeNull();
    expect(screen.getByText('Other')).toBeInTheDocument();
  });

  test('stars a publication independently of the subscription filter', async () => {
    apiMock.mockImplementation(async path => path.includes('/feeds')
      ? [{ id: 'feed/1', title: 'Science' }] : { items: [] });
    mountReader('?view=all');
    fireEvent.click(await screen.findByRole('button', { name: 'Expand Uncategorized' }));
    fireEvent.click(screen.getByRole('button', { name: 'Prioritize Science' }));
    expect(workspaceMock.setSourcePreference).toHaveBeenCalledWith('reader:feed/1', 'more');
    expect(screen.getByRole('button', { name: 'Science' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('an open story remains readable through a daily refresh until collapsed', async () => {
    let first = true;
    apiMock.mockImplementation(async path => {
      if (path.includes('/feeds')) return [];
      const items = first ? [{ ...article('Story'), content: '<p>Prose</p>' }] : [article('New arrival')];
      first = false;
      return { items };
    });
    workspaceMock.mutateItems.mockImplementationOnce(async ([item], action, { onApply }) => {
      onApply([{ ...item, state: { ...item.state, isRead: true } }]);
    });
    mountReader();
    fireEvent.click(await screen.findByText('Story'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('New arrival');
    expect(screen.getByText('Prose')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Story'));
    expect(screen.queryByText('Story')).toBeNull();
  });

  test('removing priority restores the normal window without filtering', async () => {
    workspaceMock.sourcePreferences = { 'reader:feed/1': 'more' };
    apiMock.mockImplementation(async path => path.includes('/feeds')
      ? [{ id: 'feed/1', title: 'Science' }] : { items: [] });
    mountReader('?view=all');
    fireEvent.click(await screen.findByRole('button', { name: 'Expand Uncategorized' }));
    const star = screen.getByRole('button', { name: 'Prioritize Science', pressed: true });
    fireEvent.click(star);
    expect(workspaceMock.setSourcePreference).toHaveBeenCalledWith('reader:feed/1', 'normal');
    expect(screen.getByRole('button', { name: 'Science' })).toHaveAttribute('aria-pressed', 'false');
  });

  test.each([true, false])('restores the All checkpoint via daily picks with warm rows %s', async warm => {
    const pending = Promise.withResolvers();
    workspaceMock.getSnapshot = () => warm
      ? { view: 'all', feeds: '', scrollTop: 1500, articles: [article('Cached')] } : null;
    workspaceMock.checkpoints.reader = { scrollOffset: 2200 };
    apiMock.mockImplementation(async path => {
      if (path.includes('/feeds')) return [];
      if (path.includes('/search?')) return { items: [article('Pick')] };
      return pending.promise;
    });
    mountReader();
    const inbox = screen.getByRole('region', { name: 'Reader articles' });
    await screen.findByText('Pick');
    expect(inbox.scrollTop).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'all', exact: true }));
    if (warm) {
      expect(screen.getByText('Cached')).toBeInTheDocument();
      expect(inbox.scrollTop).toBe(1500);
    }
    await act(async () => pending.resolve({ items: [article('Fresh')] }));
    expect(screen.getByText('Fresh')).toBeInTheDocument();
    expect(inbox.scrollTop).toBe(warm ? 1500 : 2200);
  });

  test('requests the full upstream page for All even when stories span several days', async () => {
    allViewWithOneArticle();
    mountReader('?view=all');
    await screen.findByText('Saved from last month');
    const [url] = apiMock.mock.calls.find(([path]) => path.startsWith('/api/v1/feed/reader/stream'));
    expect(url).not.toContain('days=');
  });

  test('subscription failure leaves the inbox available and Retry reloads subscriptions', async () => {
    let attempts = 0;
    apiMock.mockImplementation(path => {
      if (path === '/api/v1/feed/reader/feeds') {
        attempts += 1;
        return attempts === 1 ? Promise.reject(new Error('offline')) : Promise.resolve([
          { id: 'world', title: 'World', categories: [{ id: 'news', label: 'News' }] },
        ]);
      }
      if (path.startsWith('/api/v1/feed/reader/stream')) return Promise.resolve({ items: [], nextCursor: null });
      return Promise.resolve({ items: [], nextCursor: null });
    });

    mountReader('?view=all');
    // The Reader also owns an empty polite live region (role=status), so wait on the
    // message itself rather than on whichever status node exists first.
    const message = await screen.findByText(/Subscriptions are unavailable\. The inbox can still be used\./);
    expect(message.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByLabelText('Subscriptions')).toBeInTheDocument();
    expect(attempts).toBe(1);

    await screen.getByRole('button', { name: 'Retry' }).click();
    await waitFor(() => expect(attempts).toBe(2));
    expect(screen.queryByText('Subscriptions are unavailable. The inbox can still be used.')).toBeNull();
  });

  test('unknown view values fall back to the visible All view and preserve feed filters', async () => {
    apiMock.mockImplementation(path => {
      if (path === '/api/v1/feed/reader/feeds') return Promise.resolve([
        { id: 'world', title: 'World', categories: [{ id: 'news', label: 'News' }] },
      ]);
      if (path.startsWith('/api/v1/feed/reader/stream')) return Promise.resolve({ items: [], exhausted: true });
      return Promise.resolve({ annotations: [] });
    });

    mountReader('?view=old&feeds=world');

    const allView = await screen.findByRole('button', { name: 'all', exact: true });
    expect(allView).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Subscriptions')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Expand News' }));
    expect(screen.getByRole('button', { name: 'World' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/feed/reader/stream?count=50&feeds=world'),
      {},
      'GET',
      expect.anything(),
    ));
  });

  test('loads Saved from canonical Reader history instead of the three-day stream', async () => {
    mountReader('?view=saved');
    expect(await screen.findByText('Saved from last month')).toBeInTheDocument();
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/feed/search?state=saved&mode=reader'), {}, 'GET', expect.anything()));
    expect(apiMock.mock.calls.some(([path]) => path.startsWith('/api/v1/feed/reader/stream'))).toBe(false);
  });

  test('shows a plain year in group headings and bulk-action names', async () => {
    apiMock.mockImplementation(path => {
      if (path === '/api/v1/feed/reader/feeds') return Promise.resolve([]);
      if (path.startsWith('/api/v1/feed/search?')) return Promise.resolve({
        items: [{ ...article('2025 article'), published: '2025-06-01T12:00:00Z', state: { isSaved: true, isRead: false } }],
        nextCursor: null,
      });
      return Promise.resolve({ annotations: [] });
    });

    mountReader('?view=saved');

    expect(await screen.findByText('2025 article')).toBeInTheDocument();
    const yearHeading = document.querySelector('.reader-group-label');
    expect(yearHeading).toHaveTextContent('2025');
    expect(yearHeading).not.toHaveTextContent('year:');
    expect(screen.getByRole('button', { name: 'Mark all read in 2025' })).toBeInTheDocument();
  });

  test('retries every previously loaded page after item synchronization', async () => {
    const intersect = observeSentinel();
    let secondPageReads = 0;
    apiMock.mockImplementation(async path => {
      if (path.includes('/feeds')) return [];
      if (!path.includes('cursor=next')) return { items: [article('first')], nextCursor: 'next' };
      secondPageReads++;
      if (secondPageReads === 2) throw new Error('offline');
      return { items: [article(secondPageReads === 1 ? 'previous' : 'updated')] };
    });
    const view = () => <MemoryRouter initialEntries={['/feed/reader?view=saved']}><Reader /></MemoryRouter>;
    const { rerender } = render(view());
    await screen.findByText('first');
    await intersect();
    await screen.findByText('previous');

    workspaceMock.itemSyncRevision = 1;
    rerender(view());
    await screen.findByText('Articles could not be refreshed.');
    expect(screen.getByText('previous')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('updated')).toBeInTheDocument();
    expect(screen.getByText('first')).toBeInTheDocument();
  });

  test('a late item-sync read retains newer writes while reconciling other rows', async () => {
    const held = Promise.withResolvers();
    const initial = ['edited', 'other'].map(id => ({ ...article(id), state: { isRead: true, isSaved: true } }));
    let reads = 0;
    apiMock.mockImplementation(async path => {
      if (path.includes('/feeds')) return [];
      if (path.includes('/stream?')) return ++reads === 1 ? { items: initial, exhausted: true } : held.promise;
      return { annotations: [] };
    });
    workspaceMock.mutateItems.mockImplementationOnce(async ([item], action, { onApply }) => {
      expect(action).toBe('unsave');
      onApply([{ ...item, state: { isRead: true, isSaved: false } }]);
    });
    const view = () => <MemoryRouter initialEntries={['/feed/reader?view=all']}><Reader /></MemoryRouter>;
    const { rerender } = render(view());
    fireEvent.click((await screen.findByText('edited')).closest('button'));
    workspaceMock.itemSyncRevision = 1;
    rerender(view());
    await waitFor(() => expect(reads).toBe(2));
    fireEvent.click(screen.getByRole('button', { name: 'Saved', exact: true }));
    await screen.findByRole('button', { name: 'Save', exact: true });
    await act(async () => held.resolve({
      items: [initial[0], { ...initial[1], title: 'refreshed other' }], exhausted: true,
    }));
    expect(screen.getByText('refreshed other')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save', exact: true })).toBeInTheDocument();
  });

  test.each(['resolve', 'reject'])('ignores superseded history append on %s while the new stream appends', async outcome => {
    const intersect = observeSentinel();
    const historyAppend = Promise.withResolvers();
    const streamAppend = Promise.withResolvers();
    apiMock.mockImplementation(path => {
      if (path.includes('/feeds')) return Promise.resolve([]);
      if (path.includes('cursor=old')) return historyAppend.promise;
      if (path.includes('/search?')) return Promise.resolve({ items: [article('saved article')], nextCursor: 'old' });
      if (path.includes('continuation=fresh')) return streamAppend.promise;
      return Promise.resolve({ items: [article('recent article')], continuation: 'fresh' });
    });
    mountReader('?view=saved');
    await screen.findByText('saved article');
    await intersect();
    expect(screen.getByText('Loading more...')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'all', exact: true }));
    await screen.findByText('recent article');
    await intersect();
    expect(screen.getByText('Loading more...')).toBeInTheDocument();
    await act(async () => {
      if (outcome === 'resolve') historyAppend.resolve({ items: [article('obsolete article')], nextCursor: null });
      else historyAppend.reject(new Error('superseded'));
    });
    expect(screen.queryByText('obsolete article')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Loading more...')).toBeInTheDocument();
    await act(async () => streamAppend.resolve({ items: [article('fresh page')], exhausted: true }));
    expect(screen.getByText('fresh page')).toBeInTheDocument();
    expect(screen.getByText('End of Available Articles')).toBeInTheDocument();
  });

  test('pauses pagination on append failure until Retry requests the same cursor', async () => {
    const intersect = observeSentinel();
    const retry = Promise.withResolvers();
    const pageRequests = [];
    apiMock.mockImplementation(path => {
      if (path.includes('/feeds')) return Promise.resolve([]);
      if (path.includes('continuation=next')) {
        pageRequests.push(path);
        return pageRequests.length === 1 ? Promise.reject(new Error('page unavailable')) : retry.promise;
      }
      return Promise.resolve({ items: [article('first page')], continuation: 'next' });
    });
    mountReader('?view=all');
    await screen.findByText('first page');
    await intersect();
    await screen.findByRole('alert');
    await intersect({ ifObserved: true });
    expect(pageRequests).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByText('first page')).toBeInTheDocument();
    expect(pageRequests).toEqual([pageRequests[0], pageRequests[0]]);
    await act(async () => retry.resolve({ items: [article('second page')], exhausted: true }));
    expect(screen.getByText('first page')).toBeInTheDocument();
    expect(screen.getByText('second page')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a failed filter change never displays or paginates the previous route', async () => {
    observeSentinel();
    apiMock.mockImplementation(path => {
      if (path.includes('/feeds')) return Promise.resolve([]);
      if (path.includes('/search?')) return Promise.resolve({ items: [article('saved article')], nextCursor: 'history-cursor' });
      return Promise.reject(new Error('recent stream unavailable'));
    });
    const { container } = mountReader('?view=saved');
    await screen.findByText('saved article');
    fireEvent.click(screen.getByRole('button', { name: 'all', exact: true }));
    await screen.findByRole('alert');
    expect(screen.queryByText('saved article')).toBeNull();
    expect(container.querySelector('.reader-sentinel')).toBeNull();
  });

  test('the expanded player owns focus until Reader list navigation resumes', async () => {
    mountReader('?view=saved');
    const row = (await screen.findByText('Saved from last month')).closest('button');
    row.scrollIntoView = vi.fn();
    const player = render(<FeedPlayerProvider>
      <FeedPlayerSheet open item={{ title: 'Playing' }} onClose={() => {}} />
    </FeedPlayerProvider>);
    const close = screen.getByRole('button', { name: 'Close player' });
    close.focus();
    fireEvent.keyDown(close, { key: 'j' });
    fireEvent.keyDown(close, { key: 'k' });
    expect(close).toHaveFocus();
    expect(row.scrollIntoView).not.toHaveBeenCalled();

    player.unmount();
    fireEvent.keyDown(document, { key: 'j', repeat: true });
    expect(row).toHaveFocus();
    expect(row.scrollIntoView).toHaveBeenCalledOnce();
  });

  test('centers the focused article using the current motion preference', async () => {
    let reducedMotion = true;
    const matchMedia = window.matchMedia.bind(window);
    vi.spyOn(window, 'matchMedia').mockImplementation(query => (
      query === '(prefers-reduced-motion: reduce)'
        ? { get matches() { return reducedMotion; } }
        : matchMedia(query)
    ));
    apiMock.mockImplementation(async path => {
      if (path === '/api/v1/feed/reader/feeds') return [];
      if (path.startsWith('/api/v1/feed/search?')) {
        return { items: [article('First article'), article('Second article')], nextCursor: null };
      }
      return {};
    });

    mountReader('?view=saved');
    const first = (await screen.findByText('First article')).closest('button');
    const second = screen.getByText('Second article').closest('button');
    first.scrollIntoView = vi.fn();
    second.scrollIntoView = vi.fn();

    fireEvent.keyDown(document, { key: 'j' });
    expect(first).toHaveFocus();
    expect(first.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'center', behavior: 'instant' });

    reducedMotion = false;
    fireEvent.keyDown(first, { key: 'j' });
    expect(second).toHaveFocus();
    expect(second.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'center', behavior: 'smooth' });
  });

  test('keeps article shortcuts inactive while subscriptions has modal focus', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener() {}, removeEventListener() {} });
    allViewWithOneArticle();
    mountReader('?view=all');
    const title = await screen.findByText('Saved from last month');
    const header = title.closest('button');
    header.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByRole('button', { name: 'Open subscriptions' }));
    const dialog = screen.getByRole('dialog', { name: 'Subscriptions' });
    fireEvent.keyDown(dialog, { key: 'j' });
    fireEvent.keyDown(dialog, { key: 'k' });
    expect(header.scrollIntoView).not.toHaveBeenCalled();
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'j' });
    expect(header).toHaveFocus();
    expect(header.scrollIntoView).toHaveBeenCalledOnce();
  });

  test('preserves an open request while the compact media query update is arriving', async () => {
    let compact = false;
    let onChange;
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      get matches() { return compact; },
      addEventListener(_, listener) { onChange = listener; },
      removeEventListener() {},
    });
    allViewWithOneArticle();
    mountReader('?view=all');
    await screen.findByText('Saved from last month');

    compact = true;
    const opener = screen.getByRole('button', { name: 'Open subscriptions' });
    fireEvent.click(opener);
    act(() => onChange({ matches: true }));

    expect(screen.getByRole('dialog', { name: 'Subscriptions' })).toHaveFocus();
    expect(opener).toHaveAttribute('aria-expanded', 'true');
  });

  test('drops an offline retry that resolves after leaving and reopening Offline', async () => {
    const retry = Promise.withResolvers();
    listOfflineEditions.mockRejectedValueOnce(new Error('storage unavailable'))
      .mockReturnValueOnce(retry.promise)
      .mockResolvedValueOnce([{ item: article('current download') }]);
    mountReader('?view=offline');
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'saved', exact: true }));
    await screen.findByText('Saved from last month');
    fireEvent.click(screen.getByRole('button', { name: 'offline', exact: true }));
    await screen.findByText('current download');
    await act(async () => retry.resolve([{ item: article('obsolete download') }]));
    expect(screen.queryByText('obsolete download')).toBeNull();
    expect(screen.getByText('current download')).toBeInTheDocument();
  });

  test('shows the shared loading, empty and failed states for a list with no rows', async () => {
    const first = Promise.withResolvers();
    apiMock.mockImplementation(path => {
      if (path === '/api/v1/feed/reader/feeds') return Promise.resolve([]);
      if (path.startsWith('/api/v1/feed/reader/stream')) return first.promise;
      return Promise.resolve({ annotations: [] });
    });
    const { unmount } = mountReader('?view=all');
    expect(screen.getByLabelText('Loading articles')).toHaveAttribute('aria-busy', 'true');
    await act(async () => first.resolve({ items: [], exhausted: true }));
    expect(screen.getByText('No articles')).toHaveClass('ds-state__title');
    expect(screen.getByText('No feeds found')).toHaveClass('ds-state__title');
    unmount();

    apiMock.mockImplementation(path => path === '/api/v1/feed/reader/feeds'
      ? Promise.resolve([]) : Promise.reject(new Error('down')));
    mountReader('?view=saved');
    const failed = await screen.findByRole('alert');
    expect(failed).toHaveClass('ds-state--error');
    expect(failed).toHaveTextContent('Articles could not be refreshed.');
    expect(screen.queryByText('No saved articles')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  test('keeps a failed continuation as a note above the rows already loaded', async () => {
    const intersect = observeSentinel();
    apiMock.mockImplementation(path => {
      if (path === '/api/v1/feed/reader/feeds') return Promise.resolve([]);
      if (path.includes('cursor=next')) return Promise.reject(new Error('down'));
      return Promise.resolve({ items: [article('kept row')], nextCursor: 'next' });
    });
    mountReader('?view=saved');
    await screen.findByText('kept row');
    await intersect();
    const note = await screen.findByRole('alert');
    expect(note).toHaveClass('ds-callout--warning');
    expect(note).toHaveTextContent('More articles could not be loaded.');
    expect(screen.getByText('kept row')).toBeInTheDocument();
  });
});
