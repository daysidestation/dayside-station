// Play on… for several leaf items (History's ▶ when nobody has chosen a
// screen): the item action carries them all as collectionItems, in order.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const seen = [];
const verbs = [];
vi.mock("../cast/DispatchTargetPicker.jsx", () => ({ DispatchTargetPicker: (props) => { seen.push(props.source); verbs.push(props.verb); return null; } }));

import { ItemDestinationPicker } from "./ItemDestinationPicker.jsx";

describe('ItemDestinationPicker with several items', () => {
  it('plays the items as one queue, replacing what plays there', () => {
    const items = [{ id: 'plex:a', title: 'A', itemType: 'leaf' }, { id: 'plex:b', title: 'B', itemType: 'leaf' }];
    render(<MantineProvider><ItemDestinationPicker action={{ kind: 'playOn', item: items[0], items, entry: { point: 'history', position: 2 } }} onClose={() => {}} /></MantineProvider>);
    const source = seen.at(-1);
    expect(source.play).toBe('plex:a');
    expect(source.itemAction.clearRest).toBe(true);
    expect(source.itemAction.collectionItems).toEqual([{ contentId: 'plex:a', title: 'A' }, { contentId: 'plex:b', title: 'B' }]);
    expect(source.itemAction.collectionPlayContext).toMatchObject({ surface: 'media', initiation: 'sent', entry: { point: 'history', position: 2 } });
  });

  it('several items keep where the first one starts', () => {
    const items = [{ id: 'plex:a', title: 'A', itemType: 'leaf' }, { id: 'plex:b', title: 'B', itemType: 'leaf' }];
    render(<MantineProvider><ItemDestinationPicker action={{ kind: 'playOn', item: items[0], items, startAt: 0 }} onClose={() => {}} /></MantineProvider>);
    expect(seen.at(-1).itemAction.collectionItems).toEqual([{ contentId: 'plex:a', title: 'A', seconds: 0, resume: false }, { contentId: 'plex:b', title: 'B' }]);
  });

  it.each([
    [{ id: 'plex:5', title: 'Dune', type: 'album', itemType: 'container', metadata: { librarySectionTitle: 'Audiobooks' } }, 'Listen to Dune on…', 'Listen'],
    [{ id: 'immich:album:1', title: 'Lake', type: 'album', itemType: 'container' }, 'Show Lake on…', 'Show'],
    [{ id: 'plex:a', title: 'Arrival', type: 'movie' }, 'Play Arrival on…', 'Play'],
  ])('says what is done with it: %o', (item, heading, verb) => {
    render(<MantineProvider><ItemDestinationPicker action={{ kind: 'playOn', item }} onClose={() => {}} /></MantineProvider>);
    expect(screen.getByRole('dialog', { name: heading })).toBeInTheDocument();
    expect(verbs.at(-1)).toBe(verb);
  });

  it('one item stays a plain play', () => {
    const item = { id: 'plex:a', title: 'A', itemType: 'leaf' };
    render(<MantineProvider><ItemDestinationPicker action={{ kind: 'playOn', item }} onClose={() => {}} /></MantineProvider>);
    expect(seen.at(-1).itemAction.collectionItems).toBeUndefined();
    expect(seen.at(-1).itemAction.clearRest).toBe(false);
  });
});
