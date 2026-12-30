import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { NavProvider, useNav } from "./NavProvider.jsx";
import { DismissStackProvider } from "@/lib/ui/dismiss/DismissStackProvider.jsx";
import { useDismissLayer } from "@/lib/ui/dismiss/useDismissLayer.js";

function Probe() {
  const nav = useNav();
  return <output
    data-testid="nav-probe"
    data-view={nav.view}
    data-depth={nav.depth}
    data-area={nav.area}
    data-back-destination={nav.backDestination ?? ''}
    ref={(node) => { if (node) node.nav = nav; }}
  />;
}

function probe() {
  return screen.getByTestId('nav-probe');
}

function nav() {
  return probe().nav;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/media');
});

describe('Back and what is open on the page', () => {
  function OpenList({ onClose, ...options }) {
    const [open, setOpen] = React.useState(true);
    useDismissLayer(open, (event) => { setOpen(false); onClose(event); }, options);
    return open ? <div data-testid="open-list" /> : null;
  }
  const renderWith = (list) => render(<DismissStackProvider><NavProvider><Probe />{list}</NavProvider></DismissStackProvider>);

  it('Back closes an open list and stays on the page; the next Back leaves it', async () => {
    const onClose = vi.fn();
    renderWith(<OpenList onClose={onClose} />);
    act(() => nav().push('detail', { contentId: 'plex:1' }));
    act(() => window.history.back());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('open-list')).toBeNull();
    expect(probe()).toHaveAttribute('data-view', 'detail');
    expect(window.history.state.mediaNavStack.at(-1).view).toBe('detail');
    expect(location.search).toContain('view=detail');

    act(() => window.history.back());
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'home'));
  });

  it('a surface with a history entry of its own uses that entry up', async () => {
    const onClose = vi.fn();
    renderWith(<OpenList onClose={onClose} ownsHistoryEntry />);
    act(() => nav().push('detail', { contentId: 'plex:1' }));
    window.history.pushState({ ...window.history.state }, '');
    const push = vi.spyOn(window.history, 'pushState');
    act(() => window.history.back());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(push).not.toHaveBeenCalled();
    expect(probe()).toHaveAttribute('data-view', 'detail');
    push.mockRestore();
  });

  it('the page\'s own Back button goes back, whatever is open', async () => {
    const onClose = vi.fn();
    renderWith(<OpenList onClose={onClose} />);
    act(() => nav().push('detail', { contentId: 'plex:1' }));
    act(() => nav().pop());
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'home'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says how each page was reached', async () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('detail', { contentId: 'plex:1' }));
    expect(nav().arrival.how).toBe('fresh');
    act(() => nav().pop());
    await waitFor(() => expect(nav().arrival.how).toBe('back'));
    const before = nav().arrival;
    act(() => nav().goToArea('today'));
    expect(nav().arrival).not.toBe(before);
    expect(nav().arrival.how).toBe('fresh');
  });

  it('pressing the lit entry reaches its page at the top, not where it was left', async () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('browse', { path: '' }));
    act(() => nav().push('detail', { contentId: 'plex:1' }, { currentPatch: { path: '', scrollTop: 420, focusedId: 'plex:1', loadedCount: 9 } }));
    act(() => nav().goToArea('catalog'));
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'browse'));
    expect(nav().params).toEqual({ path: '' });
    expect(nav().arrival.how).toBe('fresh');
  });
});

describe('NavProvider area and browser-history contract', () => {
  it('stores browse scroll and focus on the exact history entry before pushing its child', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('browse', { path: 'plex/bluey', label: 'Bluey' }));
    const replaceHistory = vi.spyOn(window.history, 'replaceState');
    act(() => nav().push(
      'browse',
      { path: 'plex/season-2', label: 'Season 2' },
      { currentPatch: { path: 'plex/bluey', scrollTop: 420, focusedId: 'plex:season-2' } },
    ));

    expect(replaceHistory).toHaveBeenCalledTimes(1);
    expect(replaceHistory.mock.calls[0][0].mediaNavStack).toEqual([
      { view: 'home', params: {} },
      { view: 'browse', params: { path: 'plex/bluey', label: 'Bluey', scrollTop: 420, focusedId: 'plex:season-2' } },
    ]);
    expect(window.history.state.mediaNavStack).toEqual([
      { view: 'home', params: {} },
      { view: 'browse', params: { path: 'plex/bluey', label: 'Bluey', scrollTop: 420, focusedId: 'plex:season-2' } },
      { view: 'browse', params: { path: 'plex/season-2', label: 'Season 2' } },
    ]);
    replaceHistory.mockRestore();
  });

  it('lights the last menu page on the trail, whatever is opened from it', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('detail', { contentId: 'plex:arrival' }));
    expect(probe()).toHaveAttribute('data-area', 'today');
    act(() => nav().push('peek', { deviceId: 'tv-1' }));
    expect(probe()).toHaveAttribute('data-area', 'today');

    act(() => nav().goToArea('devices'));
    act(() => nav().push('nowPlaying'));
    act(() => nav().push('detail', { contentId: 'plex:arrival' }));
    expect(probe()).toHaveAttribute('data-area', 'devices');
  });

  it.each([
    ['view=detail&contentId=plex:1', 'catalog', 'Catalog', 'browse'],
    ['view=peek&deviceId=tv-1', 'devices', 'Devices', 'fleet'],
    ['view=screens', 'devices', 'Devices', 'fleet'],
    ['view=nowPlaying', 'today', 'Today', 'home'],
  ])('a page opened by a link (%s) lights its own entry, and Back goes there', (query, area, name, view) => {
    window.history.replaceState(null, '', `/media?${query}`);
    render(<NavProvider><Probe /></NavProvider>);
    expect(probe()).toHaveAttribute('data-area', area);
    expect(probe()).toHaveAttribute('data-back-destination', name);
    act(() => nav().pop());
    expect(nav()).toMatchObject({ view, area, backDestination: null });
  });

  it('reselecting Catalog returns to its top without another Back stop', async () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('browse', { path: '' }));
    act(() => nav().push('detail', { contentId: 'plex:arrival' }));
    const before = window.history.length;
    const nativeGo = window.history.go.bind(window.history);
    let lengthAtTraversal = null;
    window.history.go = (delta) => {
      lengthAtTraversal = window.history.length;
      return nativeGo(delta);
    };

    try { act(() => nav().goToArea('catalog')); } finally { window.history.go = nativeGo; }

    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'browse'));
    expect(location.search).toBe('?view=browse');
    expect(window.history.state.mediaNavStack.at(-1)).toMatchObject({ view: 'browse', params: { path: '' } });
    // Happy DOM discards the forward entry after traversal; real browsers do
    // not. Capture the value at the synchronous browser traversal seam, then
    // prove the ensuing route transition separately below.
    expect(lengthAtTraversal).toBe(before);

    act(() => window.history.back());
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'home'));
  });

  it('keeps the rendered route coherent with the current history entry until traversal pops', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('browse', { path: '' }));
    act(() => nav().push('detail', { contentId: 'plex:arrival' }));
    const historyGo = vi.spyOn(window.history, 'go').mockImplementation(() => {});

    act(() => nav().goToArea('catalog'));

    expect(historyGo).toHaveBeenCalledWith(-1);
    expect(probe()).toHaveAttribute('data-view', 'detail');
    expect(location.search).toContain('view=detail');
    expect(window.history.state.mediaNavStack.at(-1)).toMatchObject({ view: 'detail' });
    historyGo.mockRestore();
  });

  it('replays the latest competing area selection after the pending traversal arrives', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('browse', { path: '' }));
    const browseState = window.history.state;
    act(() => nav().push('detail', { contentId: 'plex:arrival' }));
    const historyGo = vi.spyOn(window.history, 'go').mockImplementation(() => {});

    act(() => nav().goToArea('catalog'));
    act(() => nav().goToArea('devices'));
    expect(probe()).toHaveAttribute('data-view', 'detail');

    act(() => {
      window.history.replaceState(browseState, '', '/media?view=browse');
      window.dispatchEvent(new PopStateEvent('popstate', { state: browseState }));
    });

    expect(probe()).toHaveAttribute('data-view', 'fleet');
    expect(location.search).toBe('?view=fleet');
    expect(window.history.state.mediaNavStack.map((entry) => entry.view)).toEqual(['home', 'browse', 'fleet']);
    historyGo.mockRestore();
  });

  it('replays a latest push only after a programmatic Back popstate arrives', () => {
    render(<NavProvider><Probe /></NavProvider>);
    const homeState = window.history.state;
    act(() => nav().push('browse', { path: '' }));
    const browseState = window.history.state;
    act(() => nav().push('detail', { contentId: 'plex:arrival' }));
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    act(() => nav().pop());
    act(() => nav().push('nowPlaying'));
    expect(probe()).toHaveAttribute('data-view', 'detail');

    act(() => {
      window.history.replaceState(browseState, '', '/media?view=browse');
      window.dispatchEvent(new PopStateEvent('popstate', { state: browseState }));
    });

    expect(probe()).toHaveAttribute('data-view', 'nowPlaying');
    expect(window.history.state.mediaNavStack.map((entry) => entry.view)).toEqual(['home', 'browse', 'nowPlaying']);
    expect(homeState.mediaNavStack.at(-1)).toMatchObject({ view: 'home' });
    historyBack.mockRestore();
  });

  it('keeps the second queued Back traversal pending until its own popstate', () => {
    render(<NavProvider><Probe /></NavProvider>);
    const homeState = window.history.state;
    act(() => nav().push('browse', { path: '' }));
    const browseState = window.history.state;
    act(() => nav().push('detail', { contentId: 'plex:arrival' }));
    const historyGo = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    act(() => nav().goToArea('catalog'));
    act(() => nav().pop());
    act(() => {
      window.history.replaceState(browseState, '', '/media?view=browse');
      window.dispatchEvent(new PopStateEvent('popstate', { state: browseState }));
    });
    act(() => nav().push('nowPlaying'));
    expect(probe()).toHaveAttribute('data-view', 'browse');

    act(() => {
      window.history.replaceState(homeState, '', '/media');
      window.dispatchEvent(new PopStateEvent('popstate', { state: homeState }));
    });
    expect(probe()).toHaveAttribute('data-view', 'nowPlaying');
    expect(window.history.state.mediaNavStack.map((entry) => entry.view)).toEqual(['home', 'nowPlaying']);
    historyGo.mockRestore();
    historyBack.mockRestore();
  });

  it.each([
    ['Today', 'home', {}],
    ['Catalog', 'browse', { path: '' }],
    ['History', 'history', {}],
    ['Devices', 'fleet', {}],
    ['Now playing', 'nowPlaying', {}],
    ['Movies', 'browse', { path: 'plex/1', label: 'Movies' }],
    ['Back', 'browse', { path: 'plex/1' }],
    ['Back', 'detail', { contentId: 'plex:2' }],
  ])('Back names the page before by its own title: %s', (title, view, params) => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push(view, params));
    act(() => nav().push('detail', { contentId: 'plex:arrival' }));
    expect(probe()).toHaveAttribute('data-back-destination', title);
  });

  it('a page can say its own title once it knows it, for the page opened from it', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('detail', { contentId: 'plex:1' }));
    const entries = window.history.length;
    act(() => nav().nameEntry('Arrival'));
    expect(window.history.length).toBe(entries);
    act(() => nav().nameEntry('Something later'));
    act(() => nav().push('peek', { deviceId: 'tv-1' }));
    expect(probe()).toHaveAttribute('data-back-destination', 'Arrival');
    expect(window.history.state.mediaNavStack[1].params).toEqual({ contentId: 'plex:1', label: 'Arrival' });
  });

  it('normalizes an unknown view URL to canonical Today state and URL', () => {
    window.history.replaceState(null, '', '/media?view=nope');
    render(<NavProvider><Probe /></NavProvider>);

    expect(probe()).toHaveAttribute('data-view', 'home');
    expect(probe()).toHaveAttribute('data-area', 'today');
    expect(location.pathname).toBe('/media');
    expect(location.search).toBe('');
  });

  it('History is a menu page of its own: its address lights it, and there is no Back button on it', () => {
    window.history.replaceState(null, '', '/media?view=history');
    render(<NavProvider><Probe /></NavProvider>);
    expect(nav()).toMatchObject({ view: 'history', area: 'history', backDestination: null });
    expect(location.search).toBe('?view=history');
  });

  it('a page opened from History keeps History lit, and Back names it', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().goToArea('history'));
    expect(location.search).toBe('?view=history');
    act(() => nav().push('detail', { contentId: 'plex:arrival' }));
    expect(nav()).toMatchObject({ area: 'history', backDestination: 'History' });
  });
});

describe('On display in the menu', () => {
  it('its page, an opened shelf and what is opened from them belong to On display', async () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().goToArea('display'));
    expect(window.location.search).toBe('?view=displays');
    act(() => nav().replace('displays', { tab: 'two' }));
    act(() => nav().nameEntry('Second tab'));
    act(() => nav().push('display', { display: 'comics' }));
    expect(window.location.search).toBe('?view=display&display=comics');
    expect(nav().backDestination).toBe('Second tab');
    act(() => nav().push('detail', { contentId: 'plex:1' }));
    expect(probe()).toHaveAttribute('data-area', 'display');
    act(() => nav().goToArea('display'));
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'displays'));
    // The entry left behind, on its tab: no second one is made.
    expect(nav().params.tab).toBe('two');
    expect(nav().depth).toBe(2);
  });

  it.each([['view=displays&tab=two', 'displays'], ['view=display&display=comics', 'display']])('opens from a link: %s', (search, view) => {
    window.history.replaceState(null, '', `/library?${search}`);
    render(<NavProvider><Probe /></NavProvider>);
    expect(probe()).toHaveAttribute('data-view', view);
    expect(probe()).toHaveAttribute('data-area', 'display');
    expect(nav().backDestination).toBe(view === 'display' ? 'On display' : null);
  });
});
