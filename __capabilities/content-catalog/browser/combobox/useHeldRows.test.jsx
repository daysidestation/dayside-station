import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { holdRows, useHeldRows } from './useHeldRows.js';

const row = (id, section) => ({ id, ...(section ? { section } : {}) });
const pressed = vi.fn();
function List({ rows, search = 'arrival', sight }) {
  const { lists: [all], inSight, hold, handProps } = useHeldRows([rows], search, { sight });
  const shown = all.slice(0, inSight);
  return (
    <>
      <input aria-label="box" onKeyDown={hold} />
      <ul {...handProps}>{shown.map((r) => <li key={r.id} data-held-row={r.id}><button onClick={() => pressed(r.id)}>{r.id}</button></li>)}</ul>
    </>
  );
}
const order = () => screen.getAllByRole('button').map((b) => b.textContent);
const found = [row('a'), row('b')];
const better = [row('top', 'Top results'), row('b', 'Movies'), row('a', 'Movies')];

beforeEach(() => { vi.useFakeTimers(); pressed.mockClear(); });
afterEach(() => vi.useRealTimers());

describe('useHeldRows', () => {
  it('puts a better answer first while nobody has touched the list', () => {
    const { rerender } = render(<List rows={found} />);
    rerender(<List rows={better} />);
    expect(order()).toEqual(['top', 'b', 'a']);
  });

  it.each([
    ['a finger', () => fireEvent.pointerDown(screen.getByText('a'), { pointerType: 'touch' })],
    ['a wheel', () => fireEvent.wheel(screen.getByText('a'))],
    ['a touch scroll', () => fireEvent.touchMove(screen.getByText('a'))],
    ['an arrow key in the box', () => fireEvent.keyDown(screen.getByLabelText('box'), { key: 'ArrowDown' })],
    ['an arrow key on a row', () => fireEvent.keyDown(screen.getByText('a'), { key: 'ArrowUp' })],
  ])('after %s what is drawn stays and what comes later goes below, until the next search', (_, touch) => {
    const { rerender } = render(<List rows={found} />);
    touch();
    rerender(<List rows={better} />);
    expect(order()).toEqual(['a', 'b', 'top']);
    rerender(<List rows={[]} search="arrivals" />);
    rerender(<List rows={found} search="arrivals" />);
    rerender(<List rows={better} search="arrivals" />);
    expect(order()).toEqual(['top', 'b', 'a']);
  });

  it.each([
    ['a mouse crossing it', () => fireEvent.pointerOver(screen.getByText('a'), { pointerType: 'mouse' })],
    ['focus on a row', () => act(() => screen.getByText('a').focus())],
    ['another key', () => fireEvent.keyDown(screen.getByText('a'), { key: 'Tab' })],
  ])('%s does not hold the list', (_, pass) => {
    const { rerender } = render(<List rows={found} />);
    pass();
    rerender(<List rows={better} />);
    expect(order()).toEqual(['top', 'b', 'a']);
  });

  it('what comes while the list is held stands right under the rows in sight, never behind Show all', () => {
    const many = (n, from = 0) => Array.from({ length: n }, (_, i) => row(`r${i + from}`));
    const { rerender } = render(<List rows={many(20)} sight={3} />);
    expect(order()).toEqual(['r0', 'r1', 'r2']);
    fireEvent.wheel(screen.getByText('r1'));
    rerender(<List rows={[row('best'), ...many(20)]} sight={3} />);
    expect(order()).toEqual(['r0', 'r1', 'r2', 'best']);
    rerender(<List rows={[row('best'), row('next'), row('last'), ...many(20)]} sight={3} />);
    expect(order()).toEqual(['r0', 'r1', 'r2', 'best', 'next', 'last']);
    rerender(<List rows={[row('best'), row('next'), row('last'), ...many(20)]} />);
    expect(order().slice(0, 8)).toEqual(['r0', 'r1', 'r2', 'best', 'next', 'last', 'r3', 'r4']);
    expect(order()).toHaveLength(23);
  });

  describe('a tap just after an answer', () => {
    const tap = (id) => { fireEvent.pointerDown(screen.getByText(id)); fireEvent.click(screen.getByText(id)); };

    it('does nothing on a row that took its place less than 400 ms before', () => {
      const { rerender } = render(<List rows={found} />);
      rerender(<List rows={better} />);
      vi.advanceTimersByTime(399);
      tap('top');
      expect(pressed).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      tap('top');
      expect(pressed.mock.calls).toEqual([['top']]);
    });

    it('works at once on a row that did not move, though others did', () => {
      const { rerender } = render(<List rows={[row('a'), row('b'), row('c')]} />);
      rerender(<List rows={[row('a'), row('c'), row('b')]} />);
      tap('a');
      expect(pressed.mock.calls).toEqual([['a']]);
      tap('c');
      expect(pressed).toHaveBeenCalledTimes(1);
    });

    it('works at once on what was added where nothing stood', () => {
      const { rerender } = render(<List rows={found} />);
      rerender(<List rows={[...found, row('c')]} />);
      tap('c');
      expect(pressed.mock.calls).toEqual([['c']]);
    });

    it('works at once on the first list of a new search', () => {
      const { rerender } = render(<List rows={found} />);
      rerender(<List rows={better} />);
      rerender(<List rows={better} search="arrivals" />);
      rerender(<List rows={[]} search="arrivals" />);
      rerender(<List rows={better} search="arrivals" />);
      tap('top');
      expect(pressed.mock.calls).toEqual([['top']]);
    });

    it('Enter on a row works at once, also after a press that did nothing', () => {
      const { rerender } = render(<List rows={found} />);
      rerender(<List rows={better} />);
      fireEvent.pointerDown(screen.getByText('top'));
      fireEvent.keyDown(screen.getByText('top'), { key: 'Enter' });
      fireEvent.click(screen.getByText('top'));
      expect(pressed.mock.calls).toEqual([['top']]);
    });
  });

  it('puts no heading between rows that are drawn, and one over what came later', () => {
    expect(holdRows(found, better)).toEqual([{ id: 'a', section: undefined }, { id: 'b', section: undefined }, { id: 'top', section: 'More results' }]);
  });

  it('keeps a drawn row its source took back', () => {
    expect(holdRows(found, [row('b')]).map((r) => r.id)).toEqual(['a', 'b']);
  });
});
