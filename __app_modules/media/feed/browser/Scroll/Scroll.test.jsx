import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import Scroll from './Scroll.jsx';

const story = { id: 'news:story', title: 'Council approves the plan', source: 'news', state: {} };
const slug = btoa(story.id).replace(/=+$/, '');
const workspace = vi.hoisted(() => ({ mutateItems: vi.fn(() => Promise.resolve()) }));

vi.mock('../FeedWorkspaceContext.jsx', () => ({
  useFeedWorkspace: () => ({
    getSnapshot: () => ({ items: [story], hasMore: false, sessionId: 'session' }),
    setSnapshot: () => {},
    getLastVisit: () => null,
    markVisited: () => {},
    mutateItems: workspace.mutateItems,
    readingPreferences: { sessionBudget: 0 },
    applyPendingMutations: items => items,
    checkpoints: {},
    sourcePreferences: {},
    setSourcePreference: () => {},
    pendingItemOperations: [],
    itemSyncRevision: 0,
  }),
}));
vi.mock('../players/FeedPlayerContext.jsx', () => ({ useFeedPlayer: () => ({ activeMedia: null, play: () => {}, stop: () => {} }) }));
// The list answers; the detail read stays pending, which the mark-read does not wait for.
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: path => path.includes('/scroll/sessions')
    ? Promise.resolve({ items: [{ id: 'news:story', title: 'Council approves the plan', source: 'news', state: {} }], hasMore: false, sessionId: 'session' })
    : new Promise(() => {}),
}));
vi.mock('./cards/index.jsx', () => ({ renderFeedCard: item => <div>{item.title}</div> }));
vi.mock('./detail/useDetailActions.js', () => ({ useDetailActions: () => ({}) }));
vi.mock('./detail/DetailModal.jsx', () => ({ default: () => null }));
vi.mock('./detail/DetailView.jsx', () => ({
  default: ({ item, onStateAction }) => <button onClick={() => onStateAction('unread')}>Mark unread: {item.title}</button>,
}));

function renderDetail() {
  const scrollRef = { current: document.createElement('div') };
  return render(
    <MemoryRouter initialEntries={[`/feed/scroll/${slug}`]}>
      <Routes>
        <Route element={<Outlet context={{ scrollRef, playback: {} }} />}>
          <Route path="/feed/scroll/:feedItemId?" element={<Scroll />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('Scroll: marking an opened item read', () => {
  beforeAll(() => {
    window.innerWidth = 390; // phone layout: the detail is the DetailView, not the desktop modal
    window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
    globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    HTMLElement.prototype.animate = () => ({ onfinish: null });
  });
  beforeEach(() => workspace.mutateItems.mockClear());

  test('opening the detail marks the item read without a "Change saved" toast', async () => {
    renderDetail();
    await waitFor(() => expect(workspace.mutateItems).toHaveBeenCalledTimes(1));
    const [items, action, options] = workspace.mutateItems.mock.calls[0];
    expect(items).toEqual([story]);
    expect(action).toBe('read');
    expect(options.toast).toBe(false);
  });

  test('a read state the person sets with a button keeps its toast', async () => {
    renderDetail();
    await waitFor(() => expect(workspace.mutateItems).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: `Mark unread: ${story.title}` }));
    const [, action, options] = workspace.mutateItems.mock.calls[1];
    expect(action).toBe('unread');
    expect(options.toast).toBeUndefined();
  });
});
