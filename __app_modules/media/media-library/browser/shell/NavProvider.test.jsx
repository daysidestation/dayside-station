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
  window.history.replaceState(null, '', '/library');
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
    act(() => nav().push('item', { contentId: 'plex:1' }));
    act(() => window.history.back());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('open-list')).toBeNull();
    expect(probe()).toHaveAttribute('data-view', 'item');
    expect(window.history.state.mediaNavStack.at(-1).view).toBe('item');
    expect(location.pathname).toBe('/library/item/plex/1');

    act(() => window.history.back());
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'today'));
  });

  it('a surface with a history entry of its own uses that entry up', async () => {
    const onClose = vi.fn();
    renderWith(<OpenList onClose={onClose} ownsHistoryEntry />);
    act(() => nav().push('item', { contentId: 'plex:1' }));
    window.history.pushState({ ...window.history.state }, '');
    const push = vi.spyOn(window.history, 'pushState');
    act(() => window.history.back());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(push).not.toHaveBeenCalled();
    expect(probe()).toHaveAttribute('data-view', 'item');
    push.mockRestore();
  });

  it('the page\'s own Back button goes back, whatever is open', async () => {
    const onClose = vi.fn();
    renderWith(<OpenList onClose={onClose} />);
    act(() => nav().push('item', { contentId: 'plex:1' }));
    act(() => nav().pop());
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'today'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says how each page was reached', async () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('item', { contentId: 'plex:1' }));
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
    act(() => nav().push('catalog', {}));
    act(() => nav().push('item', { contentId: 'plex:1' }, { currentPatch: { path: '', scrollTop: 420, focusedId: 'plex:1', loadedCount: 9 } }));
    act(() => nav().goToArea('catalog'));
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'catalog'));
    expect(nav().params).toEqual({});
    expect(nav().arrival.how).toBe('fresh');
  });
});

describe('NavProvider area and browser-history contract', () => {
  it('stores browse scroll and focus on the exact history entry before pushing its child', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('catalog', { path: 'plex/bluey', label: 'Bluey' }));
    const replaceHistory = vi.spyOn(window.history, 'replaceState');
    act(() => nav().push(
      'catalog',
      { path: 'plex/season-2', label: 'Season 2' },
      { currentPatch: { path: 'plex/bluey', scrollTop: 420, focusedId: 'plex:season-2' } },
    ));

    expect(replaceHistory).toHaveBeenCalledTimes(1);
    expect(replaceHistory.mock.calls[0][0].mediaNavStack).toEqual([
      { view: 'today', params: {} },
      { view: 'catalog', params: { path: 'plex/bluey', label: 'Bluey', scrollTop: 420, focusedId: 'plex:season-2' } },
    ]);
    expect(window.history.state.mediaNavStack).toEqual([
      { view: 'today', params: {} },
      { view: 'catalog', params: { path: 'plex/bluey', label: 'Bluey', scrollTop: 420, focusedId: 'plex:season-2' } },
      { view: 'catalog', params: { path: 'plex/season-2', label: 'Season 2' } },
    ]);
    replaceHistory.mockRestore();
  });

  it('lights the last menu page on the trail, whatever is opened from it', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('item', { contentId: 'plex:arrival' }));
    expect(probe()).toHaveAttribute('data-area', 'today');
    act(() => nav().push('device', { deviceId: 'tv-1' }));
    expect(probe()).toHaveAttribute('data-area', 'today');

    act(() => nav().goToArea('devices'));
    act(() => nav().push('now-playing'));
    act(() => nav().push('item', { contentId: 'plex:arrival' }));
    expect(probe()).toHaveAttribute('data-area', 'devices');
  });

  it.each([
    ['item/plex:1', 'catalog', 'Catalog', 'catalog'],
    ['devices/tv-1', 'devices', 'Devices', 'devices'],
    ['settings/devices', 'devices', 'Devices', 'devices'],
    ['devices/here', 'devices', 'Devices', 'devices'],
  ])('a page opened by a link (%s) lights its own entry, and Back goes there', (path, area, name, view) => {
    window.history.replaceState(null, '', `/library/${path}`);
    render(<NavProvider><Probe /></NavProvider>);
    expect(probe()).toHaveAttribute('data-area', area);
    expect(probe()).toHaveAttribute('data-back-destination', name);
    act(() => nav().pop());
    expect(nav()).toMatchObject({ view, area, backDestination: null });
  });

  it('reselecting Catalog returns to its top without another Back stop', async () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('catalog', {}));
    act(() => nav().push('item', { contentId: 'plex:arrival' }));
    const before = window.history.length;
    const nativeGo = window.history.go.bind(window.history);
    let lengthAtTraversal = null;
    window.history.go = (delta) => {
      lengthAtTraversal = window.history.length;
      return nativeGo(delta);
    };

    try { act(() => nav().goToArea('catalog')); } finally { window.history.go = nativeGo; }

    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'catalog'));
    expect(location.pathname).toBe('/library/catalog');
    expect(window.history.state.mediaNavStack.at(-1)).toMatchObject({ view: 'catalog', params: {} });
    // Happy DOM discards the forward entry after traversal; real browsers do
    // not. Capture the value at the synchronous browser traversal seam, then
    // prove the ensuing route transition separately below.
    expect(lengthAtTraversal).toBe(before);

    act(() => window.history.back());
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'today'));
  });

  it('keeps the rendered route coherent with the current history entry until traversal pops', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('catalog', {}));
    act(() => nav().push('item', { contentId: 'plex:arrival' }));
    const historyGo = vi.spyOn(window.history, 'go').mockImplementation(() => {});

    act(() => nav().goToArea('catalog'));

    expect(historyGo).toHaveBeenCalledWith(-1);
    expect(probe()).toHaveAttribute('data-view', 'item');
    expect(location.pathname).toBe('/library/item/plex/arrival');
    expect(window.history.state.mediaNavStack.at(-1)).toMatchObject({ view: 'item' });
    historyGo.mockRestore();
  });

  it('replays the latest competing area selection after the pending traversal arrives', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('catalog', {}));
    const browseState = window.history.state;
    act(() => nav().push('item', { contentId: 'plex:arrival' }));
    const historyGo = vi.spyOn(window.history, 'go').mockImplementation(() => {});

    act(() => nav().goToArea('catalog'));
    act(() => nav().goToArea('devices'));
    expect(probe()).toHaveAttribute('data-view', 'item');

    act(() => {
      window.history.replaceState(browseState, '', '/library/catalog');
      window.dispatchEvent(new PopStateEvent('popstate', { state: browseState }));
    });

    expect(probe()).toHaveAttribute('data-view', 'devices');
    expect(location.pathname).toBe('/library/devices');
    expect(window.history.state.mediaNavStack.map((entry) => entry.view)).toEqual(['today', 'catalog', 'devices']);
    historyGo.mockRestore();
  });

  it('replays a latest push only after a programmatic Back popstate arrives', () => {
    render(<NavProvider><Probe /></NavProvider>);
    const homeState = window.history.state;
    act(() => nav().push('catalog', {}));
    const browseState = window.history.state;
    act(() => nav().push('item', { contentId: 'plex:arrival' }));
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    act(() => nav().pop());
    act(() => nav().push('now-playing'));
    expect(probe()).toHaveAttribute('data-view', 'item');

    act(() => {
      window.history.replaceState(browseState, '', '/library/catalog');
      window.dispatchEvent(new PopStateEvent('popstate', { state: browseState }));
    });

    expect(probe()).toHaveAttribute('data-view', 'now-playing');
    expect(window.history.state.mediaNavStack.map((entry) => entry.view)).toEqual(['today', 'catalog', 'now-playing']);
    expect(homeState.mediaNavStack.at(-1)).toMatchObject({ view: 'today' });
    historyBack.mockRestore();
  });

  it('keeps the second queued Back traversal pending until its own popstate', () => {
    render(<NavProvider><Probe /></NavProvider>);
    const homeState = window.history.state;
    act(() => nav().push('catalog', {}));
    const browseState = window.history.state;
    act(() => nav().push('item', { contentId: 'plex:arrival' }));
    const historyGo = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    act(() => nav().goToArea('catalog'));
    act(() => nav().pop());
    act(() => {
      window.history.replaceState(browseState, '', '/library/catalog');
      window.dispatchEvent(new PopStateEvent('popstate', { state: browseState }));
    });
    act(() => nav().push('now-playing'));
    expect(probe()).toHaveAttribute('data-view', 'catalog');

    act(() => {
      window.history.replaceState(homeState, '', '/library');
      window.dispatchEvent(new PopStateEvent('popstate', { state: homeState }));
    });
    expect(probe()).toHaveAttribute('data-view', 'now-playing');
    expect(window.history.state.mediaNavStack.map((entry) => entry.view)).toEqual(['today', 'now-playing']);
    historyGo.mockRestore();
    historyBack.mockRestore();
  });

  it.each([
    ['Today', 'today', {}],
    ['Catalog', 'catalog', {}],
    ['History', 'history', {}],
    ['Devices', 'devices', {}],
    ['Now playing', 'now-playing', {}],
    ['Movies', 'catalog', { path: 'plex/1', label: 'Movies' }],
    ['Back', 'catalog', { path: 'plex/1' }],
    ['Back', 'item', { contentId: 'plex:2' }],
  ])('Back names the page before by its own title: %s', (title, view, params) => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push(view, params));
    act(() => nav().push('item', { contentId: 'plex:arrival' }));
    expect(probe()).toHaveAttribute('data-back-destination', title);
  });

  it('a page can say its own title once it knows it, for the page opened from it', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().push('item', { contentId: 'plex:1' }));
    const entries = window.history.length;
    act(() => nav().nameEntry('Arrival'));
    expect(window.history.length).toBe(entries);
    act(() => nav().nameEntry('Something later'));
    act(() => nav().push('device', { deviceId: 'tv-1' }));
    expect(probe()).toHaveAttribute('data-back-destination', 'Arrival');
    expect(window.history.state.mediaNavStack[1].params).toEqual({ contentId: 'plex:1', label: 'Arrival' });
  });

  it('an address that leads nowhere is a page of its own, and keeps the address', () => {
    window.history.replaceState(null, '', '/library?view=nope');
    render(<NavProvider><Probe /></NavProvider>);
    expect(nav()).toMatchObject({ view: 'not-found', params: { asked: '/library?view=nope' }, area: 'catalog', backDestination: 'Catalog' });
    expect(location.pathname + location.search).toBe('/library?view=nope');
    act(() => nav().goToArea('catalog'));
    expect(location.pathname + location.search).toBe('/library/catalog');
  });

  it('History is a menu page of its own: its address lights it, and there is no Back button on it', () => {
    window.history.replaceState(null, '', '/library/history');
    render(<NavProvider><Probe /></NavProvider>);
    expect(nav()).toMatchObject({ view: 'history', area: 'history', backDestination: null });
    expect(location.pathname + location.search).toBe('/library/history');
  });

  it('a page opened from History keeps History lit, and Back names it', () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().goToArea('history'));
    expect(location.pathname + location.search).toBe('/library/history');
    act(() => nav().push('item', { contentId: 'plex:arrival' }));
    expect(nav()).toMatchObject({ area: 'history', backDestination: 'History' });
  });
});

describe('On display in the menu', () => {
  it('its page, an opened shelf and what is opened from them belong to On display', async () => {
    render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().goToArea('display'));
    expect(window.location.pathname).toBe('/library/on-display');
    act(() => nav().replace('displays', { tab: 'two' }));
    act(() => nav().nameEntry('Second tab'));
    act(() => nav().push('display', { display: 'comics' }));
    expect(window.location.pathname).toBe('/library/on-display/shelf/comics');
    expect(nav().backDestination).toBe('Second tab');
    act(() => nav().push('item', { contentId: 'plex:1' }));
    expect(probe()).toHaveAttribute('data-area', 'display');
    act(() => nav().goToArea('display'));
    await waitFor(() => expect(probe()).toHaveAttribute('data-view', 'displays'));
    // The entry left behind, on its tab: no second one is made.
    expect(nav().params.tab).toBe('two');
    expect(nav().depth).toBe(2);
  });

  it.each([['on-display/two', 'displays'], ['on-display/shelf/comics', 'display'], ['on-display/arrange/two', 'arrange']])('opens from a link: %s', (path, view) => {
    window.history.replaceState(null, '', `/library/${path}`);
    render(<NavProvider><Probe /></NavProvider>);
    expect(probe()).toHaveAttribute('data-view', view);
    expect(probe()).toHaveAttribute('data-area', 'display');
    expect(nav().backDestination).toBe(view === 'displays' ? null : 'On display');
  });
});

describe('the address and the page', () => {
  const open = (address, state = null) => {
    window.history.replaceState(state, '', address);
    render(<NavProvider><Probe /></NavProvider>);
    return window.location.pathname + window.location.search + window.location.hash;
  };

  // One for each address the app wrote before its pages had their own.
  it.each([
    ['view=home', 'today', '/library'],
    ['view=home-section&section=carry-on', 'today-section', '/library/today/up-next'],
    ['view=home-section&section=picks', 'today-section', '/library/today/for-now'],
    ['view=home-section&section=favourites', 'favourites', '/library/favourites'],
    ['view=displays', 'displays', '/library/on-display'],
    ['view=displays&tab=winter', 'displays', '/library/on-display/winter'],
    ['view=display&display=comics', 'display', '/library/on-display/shelf/comics'],
    ['view=arrange&tab=winter', 'arrange', '/library/on-display/arrange/winter'],
    ['view=browse', 'catalog', '/library/catalog'],
    ['view=browse&path=plex', 'catalog', '/library/catalog/source/plex'],
    ['view=browse&path=plex%2F123', 'catalog', '/library/catalog/plex/123'],
    ['view=detail&contentId=plex%3A1', 'item', '/library/item/plex/1'],
    ['view=read&contentId=komga%3A1', 'read', '/library/read/komga/1'],
    ['view=nowPlaying', 'now-playing', '/library/devices/here'],
    ['view=fleet', 'devices', '/library/devices'],
    ['view=peek&deviceId=tv-1', 'device', '/library/devices/tv-1'],
    ['view=phone-keeps&deviceId=phone', 'kept', '/library/devices/phone/kept'],
    ['view=screens', 'house-devices', '/library/settings/devices'],
    ['view=routines', 'started-by-itself', '/library/settings/started-by-itself'],
    ['view=history', 'history', '/library/history'],
  ])('a saved link (%s) opens its page and shows the new address', (query, view, address) => {
    const steps = window.history.length;
    expect(open(`/library?${query}`)).toBe(address);
    expect(nav().view).toBe(view);
    expect(window.history.length).toBe(steps);
  });

  it('keeps what a link carries beside its page', () => {
    expect(open('/library?view=detail&contentId=plex:1&from=phone#chapter-2')).toBe('/library/item/plex/1?from=phone#chapter-2');
  });

  it('wins over what history remembered', () => {
    open('/library/history', { mediaNavStack: [{ view: 'devices', params: {} }] });
    expect(nav()).toMatchObject({ view: 'history', depth: 1 });
  });

  it('a reload keeps the trail that led to the page, with its places', () => {
    const trail = [{ view: 'catalog', params: { scrollTop: 40 } }, { view: 'item', params: { contentId: 'plex:1', label: 'Arrival' } }];
    open('/library/item/plex:1', { mediaNavStack: trail });
    expect(nav()).toMatchObject({ view: 'item', depth: 2, params: { label: 'Arrival' }, backDestination: 'Catalog' });
  });

  it('drops a trail from before the pages had their names', () => {
    open('/library?view=detail&contentId=plex:1', { mediaNavStack: [{ view: 'home', params: {} }, { view: 'detail', params: { contentId: 'plex:1' } }] });
    expect(nav()).toMatchObject({ view: 'item', depth: 1, params: { contentId: 'plex:1' } });
  });

  it('something without an address shows the address it was opened from, and survives a reload', () => {
    const { unmount } = render(<NavProvider><Probe /></NavProvider>);
    act(() => nav().goToArea('catalog'));
    act(() => nav().push('item', { contentId: 'url:https://a.test/b' }));
    expect(window.location.pathname).toBe('/library/catalog');
    unmount();
    render(<NavProvider><Probe /></NavProvider>);
    expect(nav()).toMatchObject({ view: 'item', depth: 3, params: { contentId: 'url:https://a.test/b' } });
  });

  it('an old link to something without an address keeps it, and survives a reload', () => {
    const link = '/library?view=detail&contentId=url:https://a.test/b';
    expect(open(link)).toBe(link);
    expect(nav()).toMatchObject({ view: 'item', params: { contentId: 'url:https://a.test/b' } });
    act(() => nav().goToArea('today'));
    expect(window.location.pathname + window.location.search).toBe('/library');
  });
});
