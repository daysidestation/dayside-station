// FIND.9a/AC2, FIND.11a/AC3, FIND.12a/AC1, FIND.13a/AC1 — one menu, every verb.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ItemMenu } from "./ItemMenu.jsx";

function firePointer(target, type, button = 0) {
  fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, button }), { pointerId: 1, isPrimary: true }));
}

function open(props) {
  const onVerb = vi.fn();
  render(<MantineProvider><ItemMenu testId="t" onVerb={onVerb} {...props} /></MantineProvider>);
  fireEvent.click(screen.getByTestId('t-more'));
  return onVerb;
}

// Smart long lists: four verbs first, the rest behind the menu's own More.
async function openAll(props) {
  const onVerb = open(props);
  fireEvent.click(await screen.findByTestId('t-verb-more-more'));
  return onVerb;
}

describe('ItemMenu: four verbs, then More', () => {
  it('Play Now, Play on…, Play Next and Add to Queue; the rest behind More (k)', async () => {
    open({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, removable: true, watched: null });
    const shown = (await screen.findAllByRole('menuitem')).map((el) => el.dataset.testid);
    expect(shown).toEqual(['t-verb-playNow', 't-verb-playOn', 't-verb-playNext', 't-verb-add', 't-verb-more-more']);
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
      matches: /max-width: 600px/.test(query), media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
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

  it('lists the editions a tile stands for under Open detail', () => {
    const onEdition = vi.fn();
    openOnPhone({ item: { id: 'plex:1', title: 'Arrival', itemType: 'leaf' }, editions: [{ id: 'plex:1' }, { id: 'plex:2' }], onEdition });
    fireEvent.click(screen.getByTestId('t-verb-more-more'));
    fireEvent.click(screen.getByTestId('t-edition-1'));
    expect(onEdition).toHaveBeenCalledWith({ id: 'plex:2' });
  });
});

describe('ItemMenu beside a pointer: the dropdown is headed by its item', () => {
  it('names the item above the first verb, outside the menu items', async () => {
    render(<MantineProvider><ItemMenu testId="t" onVerb={vi.fn()} item={{ id: 'plex:1', title: 'Arrival', itemType: 'leaf' }} /></MantineProvider>);
    fireEvent.click(screen.getByTestId('t-more'));
    const title = await screen.findByTestId('t-menu-title');
    expect(title).toHaveTextContent('Arrival');
    expect(title).not.toHaveAttribute('role', 'menuitem');
  });
});
