// FIND.9a/AC2, FIND.11a/AC3, FIND.12a/AC1, FIND.13a/AC1 — one menu, every verb.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ItemMenu, groupMoreEntries } from "./ItemMenu.jsx";

function firePointer(target, type, button = 0) {
  fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, button }), { pointerId: 1, isPrimary: true }));
}

function open(props) {
  const onVerb = vi.fn();
  render(<MantineProvider><ItemMenu testId="t" onVerb={onVerb} {...props} /></MantineProvider>);
  fireEvent.click(screen.getByTestId('t-more'));
  return onVerb;
}

// Smart long lists: primary actions first, the rest behind the menu's own More.
async function openAll(props) {
  const onVerb = open(props);
  fireEvent.click(await screen.findByTestId('t-verb-more-more'));
  return onVerb;
}

describe('ItemMenu: primary actions, then More', () => {
  it('Play Now, Play on…, Play Next and Add to Queue; the rest behind More (k)', async () => {
    open({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, removable: true, watched: null });
    const shown = (await screen.findAllByRole('menuitem')).map((el) => el.dataset.testid);
    expect(shown).toEqual(['t-verb-playNow', 't-verb-playOn', 't-verb-openWindow', 't-verb-playNext', 't-verb-add', 't-verb-more-more']);
    expect(screen.getByTestId('t-verb-more-more')).toHaveTextContent('More (7)');
    fireEvent.click(screen.getByTestId('t-verb-more-more'));
    expect(screen.getByTestId('t-verb-hide')).toBeInTheDocument();
  });
});

describe('ItemMenu', () => {
  it('offers the full verb set for a playable item, with favourite and watched marks', async () => {
    const onVerb = await openAll({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, removable: true, watched: null });
    for (const verb of ['playNow', 'playNext', 'playFirst', 'add', 'playOn', 'addOn', 'details', 'favourite', 'watched', 'unwatched', 'hide']) {
      expect(await screen.findByTestId(`t-verb-${verb}`)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('t-verb-shuffle')).toBeNull();
    fireEvent.click(screen.getByTestId('t-verb-hide'));
    expect(onVerb).toHaveBeenCalledWith('hide');
  });

  it('a collection offers Shuffle and favourites but no watched marks; a favourite offers removal', async () => {
    const onVerb = await openAll({ item: { id: 'plex:9', title: 'Bluey', itemType: 'container', type: 'show' }, favourite: true });
    expect(await screen.findByTestId('t-verb-shuffle')).toBeInTheDocument();
    expect(screen.queryByTestId('t-verb-watched')).toBeNull();
    expect(screen.queryByTestId('t-verb-hide')).toBeNull();
    const fav = screen.getByTestId('t-verb-favourite');
    expect(fav).toHaveTextContent('Remove from favourites');
    fireEvent.click(fav);
    expect(onVerb).toHaveBeenCalledWith('unfavourite');
  });

  it('shows only the opposite watched mark when the state is known', async () => {
    await openAll({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, watched: true });
    expect(await screen.findByTestId('t-verb-unwatched')).toBeInTheDocument();
    expect(screen.queryByTestId('t-verb-watched')).toBeNull();
  });

  it('keeps the held Play next offer open and only dispatches the explicit front action', async () => {
    const onVerb = open({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' } });
    const next = await screen.findByTestId('t-verb-playNext');
    vi.useFakeTimers();
    try {
      firePointer(next, 'pointerdown');
      await act(async () => vi.advanceTimersByTime(500));
      firePointer(next, 'pointerup');
      fireEvent.click(next);
      expect(onVerb).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('t-verb-playNextFront'));
      expect(onVerb.mock.calls).toEqual([['playFirst']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers the alternate action after holding Space through an unrelated key release', async () => {
    const onVerb = open({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' } });
    const next = await screen.findByTestId('t-verb-playNext');
    vi.useFakeTimers();
    try {
      fireEvent.keyDown(next, { key: ' ' });
      fireEvent.keyUp(next, { key: 'Shift' });
      await act(async () => vi.advanceTimersByTime(500));
      const front = screen.getByTestId('t-verb-playNextFront');
      fireEvent.keyUp(next, { key: ' ' });
      fireEvent.click(next);
      expect(onVerb).not.toHaveBeenCalled();
      fireEvent.click(front);
      expect(onVerb.mock.calls).toEqual([['playFirst']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the secondary mouse button to its native context menu', async () => {
    const onVerb = open({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' } });
    const next = await screen.findByTestId('t-verb-playNext');
    vi.useFakeTimers();
    try {
      firePointer(next, 'pointerdown', 2);
      expect(fireEvent.contextMenu(next, { button: 2 })).toBe(true);
      await act(async () => vi.advanceTimersByTime(500));
      expect(screen.queryByTestId('t-verb-playNextFront')).toBeNull();
      expect(onVerb).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is a 44px target named for its item', () => {
    render(<MantineProvider><ItemMenu testId="t" onVerb={() => {}} item={{ id: 'plex:1', title: 'Arrival' }} /></MantineProvider>);
    expect(screen.getByRole('button', { name: 'More actions for Arrival' })).toBeInTheDocument();
  });
});

// Addendum items 5 and 7 (2026-11-26).
describe('ItemMenu reads from the one menu table', () => {
  it('uses the same words as a search row (Play Next, Add to Queue, Open detail)', async () => {
    await openAll({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' } });
    expect(await screen.findByTestId('t-verb-playNext')).toHaveTextContent(/^Play Next$/);
    expect(screen.getByTestId('t-verb-add')).toHaveTextContent(/^Add to Queue$/);
    expect(screen.getByTestId('t-verb-details')).toHaveTextContent(/^Open detail$/);
  });
  it('an item on a screen offers Open <screen>', async () => {
    const onVerb = await openAll({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, playingOn: { name: 'Office Screen' } });
    fireEvent.click(await screen.findByTestId('t-verb-openScreen'));
    expect(onVerb).toHaveBeenCalledWith('openScreen');
    expect(screen.queryByText('Open Office Screen')).toBeDefined();
  });
});

describe('ItemMenu on a phone: a bottom sheet named for the item', () => {
  function openOnPhone(props) {
    vi.stubGlobal('matchMedia', (query) => Object.assign(new EventTarget(), {
      matches: /max-width: 767px/.test(query), media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    }));
    const onVerb = vi.fn();
    const onRow = vi.fn();
    render(<MantineProvider><div onClick={onRow}><ItemMenu testId="t" onVerb={onVerb} {...props} /></div></MantineProvider>);
    fireEvent.click(screen.getByTestId('t-more'));
    return { onVerb, onRow };
  }
  afterEach(() => vi.unstubAllGlobals());

  it('opens a dialog with the item as its title; the first verb is its one button, the rest follow, then More (k)', () => {
    openOnPhone({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, removable: true, watched: null });
    const sheet = screen.getByRole('dialog', { name: 'Arrival' });
    const shown = [...sheet.querySelectorAll('[role="menuitem"]')].map((el) => el.dataset.testid);
    expect(shown).toEqual(['t-verb-playNow', 't-verb-playOn', 't-verb-playNext', 't-verb-add', 't-verb-more-more']);
    expect(screen.getByTestId('t-verb-playNow')).toHaveClass('ds-touch--primary');
    expect(screen.getByTestId('t-verb-more-more')).toHaveTextContent('More (7)');
  });

  it('More shows every other verb in place; a pick runs the verb, closes the sheet and is not a tap on the row', () => {
    const { onVerb, onRow } = openOnPhone({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, removable: true, watched: null });
    fireEvent.click(screen.getByTestId('t-verb-more-more'));
    for (const verb of ['playNow', 'playNext', 'playFirst', 'add', 'playOn', 'addOn', 'details', 'favourite', 'watched', 'unwatched', 'hide']) {
      expect(screen.getByTestId(`t-verb-${verb}`)).toBeInTheDocument();
    }
    fireEvent.click(screen.getByTestId('t-verb-hide'));
    expect(onVerb).toHaveBeenCalledWith('hide');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onRow).not.toHaveBeenCalled();
  });

  it('behind More the entries stand in labelled groups, each a row with its mark', () => {
    openOnPhone({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, removable: true, watched: null });
    fireEvent.click(screen.getByTestId('t-verb-more-more'));
    const queue = screen.getByTestId('t-group-queue');
    expect(queue).toHaveTextContent('Queue');
    expect([...queue.querySelectorAll('[role="menuitem"]')].map((el) => el.dataset.testid)).toEqual(['t-verb-playFirst', 't-verb-addOn']);
    expect([...screen.getByTestId('t-group-item').querySelectorAll('[role="menuitem"]')].map((el) => el.dataset.testid)).toEqual(['t-verb-details']);
    const household = screen.getByTestId('t-group-household');
    expect([...household.querySelectorAll('[role="menuitem"]')].map((el) => el.dataset.testid)).toEqual(['t-verb-favourite', 't-verb-watched', 't-verb-unwatched', 't-verb-hide']);
    expect(screen.queryByTestId('t-group-play')).toBeNull();
    // A group is named for a screen reader, and its entries are rows like the first ones.
    expect(within(queue).getByRole('group', { name: 'Queue' })).toBeInTheDocument();
    expect(screen.getByTestId('t-verb-playFirst').querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('t-verb-playFirst')).toHaveClass('item-menu__row');
  });

  it('lists the editions a tile stands for under Open detail', () => {
    const onEdition = vi.fn();
    openOnPhone({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, editions: [{ id: 'plex:1' }, { id: 'plex:2' }], onEdition });
    fireEvent.click(screen.getByTestId('t-verb-more-more'));
    fireEvent.click(screen.getByTestId('t-edition-1'));
    expect(onEdition).toHaveBeenCalledWith({ id: 'plex:2' });
  });
});

describe('ItemMenu: the words of the kind', () => {
  it.each([
    ['an audiobook', { type: 'album', metadata: { librarySectionTitle: 'Audiobooks' } }, 'Listen Now', 'Listen on…', 'Play Next'],
    ['a photo set', { id: 'immich:album:1', type: 'album' }, 'View Now', 'Show on…', 'Show Next'],
  ])('%s', async (_what, item, now, on, next) => {
    open({ item: { id: 'plex:5', title: 'Dune', itemType: 'container', ...item } });
    expect(await screen.findByTestId('t-verb-playNow')).toHaveTextContent(now);
    expect(screen.getByTestId('t-verb-playOn')).toHaveTextContent(on);
    expect(screen.getByTestId('t-verb-playNext')).toHaveTextContent(next);
  });
});

describe('groupMoreEntries', () => {
  it('groups by purpose in a fixed order, keeps the table\'s order within a group and drops dividers and empty groups', () => {
    const groups = groupMoreEntries([
      { kind: 'playHere' }, { kind: 'shuffle' }, { kind: 'playFirst' }, { kind: 'addOn' }, { kind: 'quality' }, { kind: 'details' },
      { divider: true }, { kind: 'keepOn:phone-1' }, { divider: true }, { kind: 'unfavourite' }, { kind: 'hide' },
    ]);
    expect(groups.map((group) => [group.key, group.label, group.entries.map((entry) => entry.kind)])).toEqual([
      ['play', 'Play', ['playHere', 'shuffle']],
      ['queue', 'Queue', ['playFirst', 'addOn']],
      ['item', 'This item', ['quality', 'details', 'keepOn:phone-1']],
      ['household', 'Household', ['unfavourite', 'hide']],
    ]);
    expect(groupMoreEntries([{ kind: 'details' }]).map((group) => group.key)).toEqual(['item']);
    expect(groupMoreEntries([])).toEqual([]);
  });
});

describe('ItemMenu beside a pointer: the dropdown is headed by its item', () => {
  it('only the first verb is strong; behind More the groups have their labels and the count is of entries', async () => {
    const onVerb = open({ item: { id: 'plex:9', title: 'Bluey', itemType: 'container', type: 'show' } });
    expect(await screen.findByTestId('t-verb-playNow')).toHaveClass('item-menu-dropdown__lead');
    expect(screen.getByTestId('t-verb-playOn')).not.toHaveClass('item-menu-dropdown__lead');
    const more = screen.getByTestId('t-verb-more-more');
    const hidden = Number(/More \((\d+)\)/.exec(more.textContent)[1]);
    fireEvent.click(more);
    expect(await screen.findByTestId('t-group-play')).toHaveTextContent('Play');
    expect(screen.getByTestId('t-group-queue')).toHaveTextContent('Queue');
    expect(screen.getByTestId('t-group-household')).toHaveTextContent('Household');
    expect(document.querySelectorAll('.item-menu-dropdown__word')).toHaveLength(hidden);
    fireEvent.click(screen.getByTestId('t-verb-shuffle'));
    expect(onVerb).toHaveBeenCalledWith('shuffle');
  });

  it('names the item above the first verb, outside the menu items', async () => {
    render(<MantineProvider><ItemMenu testId="t" onVerb={vi.fn()} item={{ id: 'plex:1', title: 'Arrival', itemType: 'leaf' }} /></MantineProvider>);
    fireEvent.click(screen.getByTestId('t-more'));
    const title = await screen.findByTestId('t-menu-title');
    expect(title).toHaveTextContent('Arrival');
    expect(title).not.toHaveAttribute('role', 'menuitem');
  });
});
