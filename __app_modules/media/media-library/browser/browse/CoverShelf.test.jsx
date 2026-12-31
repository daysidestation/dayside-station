// A shelf of covers: one frame that every picture fills, full rows, and only pictures in sight are read.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { DisplayShelves, ShelvesShape, shelfCode } from './CoverShelf.jsx';

const WIDTH = 1320;
let near;
const title = (n, shape = 'tall', more = {}) => ({ id: `plex:${n}`, title: `Title ${n}`, type: 'issue', parentTitle: `Book ${n}`, art: { url: `/api/v1/proxy/plex/library/metadata/${n}/thumb/1`, shape }, ...more });
const shelf = (id, titles, more = {}) => ({ id, name: `Shelf ${id}`, note: 'Until 6 January', total: titles.length, titles, ...more });
const talls = (from, count) => Array.from({ length: count }, (_, i) => title(from + i));
const draw = (shelves, props = {}) => render(<DisplayShelves shelves={shelves} onShelf={vi.fn()} onTitle={vi.fn()} {...props} />);
const rowOf = (id) => screen.getByTestId(`display-shelf-${id}`);
const covers = (id) => within(within(rowOf(id)).getByRole('list')).getAllByRole('button');

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH);
  near = new Map();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(tell) { this.tell = tell; }
    observe(node) { near.set(node, () => this.tell([{ isIntersecting: true, target: node }])); }
    disconnect() {}
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const scrollTo = (id) => act(() => { for (const [node, tell] of near) if (rowOf(id).contains(node)) tell(); });

describe('a shelf', () => {
  it('its whole heading opens it, and says the note and how many titles there are', () => {
    const onShelf = vi.fn();
    draw([shelf('a', talls(1, 12), { total: 30 }), shelf('b', talls(20, 12), { note: null, total: 1 })], { onShelf });
    const heading = within(rowOf('a')).getByRole('heading', { level: 2 });
    fireEvent.click(within(heading).getByRole('button', { name: 'Shelf a Until 6 January · 30 titles' }));
    expect(onShelf).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(within(rowOf('b')).getByRole('heading')).toHaveTextContent('Shelf b 1 title');
  });

  it('all covers have one box, whatever their pictures are, and fill the row; a cover opens its title', () => {
    const onTitle = vi.fn();
    draw([shelf('a', [title(1), title(2, 'square'), title(3, 'vertical'), title(4, 'landscape'), ...talls(5, 8)])], { onTitle });
    const all = covers('a');
    const boxes = all.map((cover) => [cover.querySelector('[data-frame]').style.height, cover.closest('li').style.width, cover.querySelector('[data-frame]').dataset.frame].join());
    expect(new Set(boxes).size).toBe(1);
    expect(boxes[0]).toMatch(/,tall$/);
    const used = all.reduce((sum, cover) => sum + parseFloat(cover.closest('li').style.width), 14 * (all.length - 1));
    expect(used).toBeLessThanOrEqual(WIDTH);
    expect(used).toBeGreaterThan(WIDTH - 2);
    expect(all[0]).toHaveAccessibleName('Title 1, Book 1');
    fireEvent.click(all[0]);
    expect(onTitle).toHaveBeenCalledWith(expect.objectContaining({ id: 'plex:1' }), 0, expect.objectContaining({ id: 'a' }));
  });

  it('asks for every picture in the shape of the frame, also one of another shape', () => {
    draw([shelf('a', [title(1), title(2, 'square'), title(3, 'landscape'), ...talls(4, 9)])]);
    scrollTo('a');
    const asked = [...rowOf('a').querySelectorAll('img')].map((img) => /width=(\d+)&height=(\d+)&minSize=1/.exec(img.getAttribute('src')).slice(1).join('x'));
    expect(new Set(asked)).toEqual(new Set(['240x360']));
  });

  it('a film has its title alone under it: its parent is only the library it is in', () => {
    draw([shelf('a', [title(1, 'tall', { type: 'movie', parentTitle: 'Movies' }), ...talls(2, 11)])]);
    expect(covers('a')[0]).toHaveAccessibleName('Title 1');
  });

  it('reads the pictures of a shelf when it comes into sight, in a small size', () => {
    draw([shelf('a', talls(1, 12)), shelf('b', talls(20, 12))]);
    expect(rowOf('a').querySelectorAll('img')).toHaveLength(0);
    scrollTo('a');
    expect(rowOf('a').querySelectorAll('img')).toHaveLength(covers('a').length);
    expect(rowOf('b').querySelectorAll('img')).toHaveLength(0);
    expect(rowOf('a').querySelector('img').getAttribute('src')).toMatch(/\/photo\/:\/transcode\?width=240&height=360/);
  });

  it('with no picture, or one that does not load, the title stands in the frame', () => {
    draw([shelf('a', [title(1, null, { art: null }), title(2), ...talls(3, 10)])]);
    scrollTo('a');
    const inFrame = (i) => covers('a')[i].querySelector('[data-frame]').textContent;
    expect([inFrame(0), inFrame(1)]).toEqual(['Title 1', '']);
    fireEvent.error(covers('a')[1].querySelector('img'));
    expect(inFrame(1)).toBe('Title 2');
  });
});

describe('the shape', () => {
  it('has the heights and widths of the shelves it stands for, and takes no focus', () => {
    const shelves = [shelf('a', [title(1), title(2, 'square'), ...talls(3, 10)]), shelf('b', [title(20, 'landscape'), title(21, 'landscape')]), { ...shelf('c', talls(30, 24)), rows: 2 }];
    const frames = (root) => [...root.querySelectorAll('[data-frame]')].map(({ style, parentElement }) => [style.height, parentElement.closest('li').style.width]);
    const { container, unmount } = draw(shelves);
    const real = frames(container);
    unmount();
    const shape = render(<ShelvesShape shapes={shelves.map(shelfCode)} />).container;
    expect(frames(shape)).toEqual(real);
    expect(shape.querySelectorAll('.cover-row')).toHaveLength(4);
    expect(shape.querySelectorAll('button, a, [tabindex]')).toHaveLength(0);
    expect(shape.firstChild).toHaveAttribute('aria-hidden', 'true');
  });
});
