import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { holdRows, useHeldRows } from './useHeldRows.js';

const row = (id, section) => ({ id, ...(section ? { section } : {}) });
const pressed = vi.fn();
function List({ rows, search = 'arrival' }) {
  const { lists: [shown], hold, handProps } = useHeldRows([rows], search);
  return (
    <>
      <input aria-label="box" onKeyDown={hold} />
      <ul {...handProps}>{shown.map((r) => <li key={r.id}><button onClick={() => pressed(r.id)}>{r.id}</button></li>)}</ul>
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
    ['a pointer over it', () => fireEvent.pointerOver(screen.getByText('a'), { pointerType: 'mouse' })],
    ['a wheel', () => fireEvent.wheel(screen.getByText('a'))],
    ['a key in the box', () => fireEvent.keyDown(screen.getByLabelText('box'), { key: 'ArrowDown' })],
    ['focus on a row', () => act(() => screen.getByText('a').focus())],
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

  it('a tap within 600 ms of a move does nothing; a later one, and one on rows that did not move, act', () => {
    const tap = (id) => { fireEvent.pointerDown(screen.getByText(id)); fireEvent.click(screen.getByText(id)); };
    const { rerender, unmount } = render(<List rows={found} />);
    rerender(<List rows={better} />);
    vi.advanceTimersByTime(500);
    tap('top');
    expect(pressed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    tap('top');
    expect(pressed).toHaveBeenCalledWith('top');
    unmount();
    const next = render(<List rows={found} />);
    next.rerender(<List rows={[...found, row('c')]} />);
    tap('a');
    expect(pressed).toHaveBeenLastCalledWith('a');
  });

  it('puts no heading between rows that are drawn, and one over what came later', () => {
    expect(holdRows(found, better)).toEqual([{ id: 'a', section: undefined }, { id: 'b', section: undefined }, { id: 'top', section: 'More results' }]);
  });

  it('keeps a drawn row its source took back', () => {
    expect(holdRows(found, [row('b')]).map((r) => r.id)).toEqual(['a', 'b']);
  });
});
