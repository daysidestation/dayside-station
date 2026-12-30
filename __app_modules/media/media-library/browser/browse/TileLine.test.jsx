// A start-page section is a short list: at most `limit` items, the rest
// counted under "See all (k)"; nothing is clipped and nothing scrolls sideways.
// Opened whole (TileGrid) it shows every item, its lead apart from its rows.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

import mediaLog from "../logging/mediaLog.js";
import { ArtFrame } from "../shared/ArtFrame.jsx";
import { TileLine, TileGrid, shownCount } from "./TileLine.jsx";

describe('shownCount', () => {
  it('shows up to the limit, and everything when there is none', () => {
    expect(shownCount(9, 5)).toBe(5);
    expect(shownCount(3, 5)).toBe(3);
    expect(shownCount(9, null)).toBe(9);
    expect(shownCount(9)).toBe(9);
  });

  it('shows at least one item, and none when there are none', () => {
    expect(shownCount(4, 0)).toBe(1);
    expect(shownCount(0, 5)).toBe(0);
  });
});

const tiles = (n) => Array.from({ length: n }, (_, i) => <div key={i} data-testid={`t-${i}`}>Tile {i}</div>);

describe('TileLine', () => {
  const renderLine = (n, { limit = 5, onSeeAll = vi.fn() } = {}) => render(
    <MantineProvider><TileLine id="carry-on" title="Carry on" tiles={tiles(n)} limit={limit} onSeeAll={onSeeAll} /></MantineProvider>,
  );

  it('nine items under a limit of five: five shown, then "See all (4)"', () => {
    const onSeeAll = vi.fn();
    renderLine(9, { onSeeAll });
    const cells = [...document.querySelectorAll('.home-line-cell')];
    expect(cells).toHaveLength(9);
    expect(cells.filter((c) => !c.hidden)).toHaveLength(5);
    expect(cells.slice(5).every((c) => c.hidden)).toBe(true);
    expect(screen.getByTestId('home-line-carry-on')).toHaveAttribute('data-shown', '5');
    fireEvent.click(screen.getByRole('button', { name: 'See all (4)' }));
    expect(onSeeAll).toHaveBeenCalledWith(4);
    expect(mediaLog.homeSeeAll).toHaveBeenCalledWith({ section: 'carry-on', shown: 5, hidden: 4 });
  });

  it('within the limit: every item and no See all', () => {
    renderLine(3);
    expect([...document.querySelectorAll('.home-line-cell')].every((c) => !c.hidden)).toBe(true);
    expect(screen.queryByRole('button', { name: /See all/ })).toBeNull();
  });

  it('no limit: every item', () => {
    renderLine(9, { limit: null });
    expect([...document.querySelectorAll('.home-line-cell')].every((c) => !c.hidden)).toBe(true);
    expect(screen.queryByRole('button', { name: /See all/ })).toBeNull();
  });

  it('carries the heading action beside See all', () => {
    render(
      <MantineProvider>
        <TileLine id="picks" title="Something for now" tiles={tiles(7)} limit={5} onSeeAll={vi.fn()} action={<span data-testid="act">Surprise me</span>} />
      </MantineProvider>,
    );
    const head = screen.getByTestId('home-row-picks').querySelector('.home-row-head-actions');
    expect(within(head).getByTestId('act')).toBeInTheDocument();
    expect(within(head).getByTestId('home-see-all-picks')).toHaveTextContent('See all (2)');
  });
});

describe('the covers of a section', () => {
  const Tile = ({ item, layout }) => <ArtFrame item={item} alone={layout === 'lead'} testId={`art-${item.id}`} />;
  const tile = (id, shape, layout = 'row') => <Tile key={id} item={{ id, thumbnail: `/${id}`, art: { shape } }} layout={layout} />;
  const setOf = (id) => screen.getByTestId(`art-${id}`).closest('[data-art-mix]');

  it('the lead stands apart in its own shape; the rows shown are one set', () => {
    const tiles = [tile('a', 'landscape', 'lead'), tile('b', 'tall'), tile('c', 'tall'), tile('d', 'square')];
    const { rerender } = render(<MantineProvider><TileLine id="x" title="X" tiles={tiles} limit={3} /></MantineProvider>);
    expect(setOf('a')).toBeNull();
    // The square one is past the limit: it does not count.
    expect(setOf('b')).toHaveAttribute('data-art-mix', 'uniform');
    rerender(<MantineProvider><TileGrid id="x" title="X" tiles={tiles} /></MantineProvider>);
    expect(setOf('a')).toBeNull();
    expect(setOf('b')).toHaveAttribute('data-art-mix', 'mixed');
    expect(screen.getByTestId('art-b')).toHaveAttribute('data-art-frame', 'square');
  });
});

describe('TileGrid', () => {
  it('shows every item: the lead apart, the rest as rows, with the count and the way back', () => {
    const onBack = vi.fn();
    render(<MantineProvider><TileGrid id="carry-on" title="Carry on" tiles={tiles(4)} onBack={onBack} backTo="Devices" /></MantineProvider>);
    const grid = screen.getByTestId('home-grid-carry-on');
    expect(grid.querySelector('.home-grid-lead')).toContainElement(screen.getByTestId('t-0'));
    expect(grid.querySelector('.home-grid-rows').children).toHaveLength(3);
    expect(within(grid).getByLabelText('4 items')).toHaveTextContent('4');
    expect(screen.getByTestId('home-section-back')).toHaveTextContent('Devices');
    fireEvent.click(screen.getByTestId('home-section-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('heads the rows with each new group name, never the lead', () => {
    render(<MantineProvider><TileGrid id="carry-on" title="Carry on" tiles={tiles(5)} labels={[null, 'Today', 'Today', 'Yesterday', 'Yesterday']} /></MantineProvider>);
    const rows = screen.getByTestId('home-grid-carry-on').querySelector('.home-grid-rows');
    expect([...rows.children].map((el) => (el.matches('.home-group-label') ? el.textContent : el.dataset.testid)))
      .toEqual(['Today', 't-1', 't-2', 'Yesterday', 't-3', 't-4']);
  });

  it('with nothing in it: its empty state in place of the list', () => {
    render(<MantineProvider><TileGrid id="favourites" title="Favourites" tiles={[]} empty={<p data-testid="nothing">Nothing yet</p>} /></MantineProvider>);
    expect(screen.getByTestId('nothing')).toBeInTheDocument();
    expect(document.querySelector('.home-grid')).toBeNull();
  });
});
