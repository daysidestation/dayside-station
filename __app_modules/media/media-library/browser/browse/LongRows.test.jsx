// @vitest-environment jsdom
import React, { useRef } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LongRows } from './LongRows.jsx';
import { firstThat } from './scrollRows.js';

// 10 to a line, a line 100 px, a window of 1000 px.
let scrolled = 0;
beforeEach(() => {
  scrolled = 0;
  vi.stubGlobal('requestAnimationFrame', (run) => { run(); return 0; });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    if (this.dataset.testid === 'scroll-host') return { top: 0, bottom: 1000, height: 1000 };
    const top = Math.floor(Number(this.dataset.rowAt) / 10) * 100 - scrolled;
    return { top, bottom: top + 100, height: 100 };
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const draw = vi.fn((row, at) => <li data-row-at={at} data-look-id={row.id} data-awake=""><button type="button">{row.id}</button></li>);
const rest = (row, at) => <li data-row-at={at} data-look-id={row.id}>{row.id}</li>;
const before = (row) => (row.id === 'r0' ? <li>A</li> : null);
const drawUnread = (at) => <li key={`unread ${at}`} data-row-at={at} data-unread="" />;
function Page({ count, place = 'films', openAt = null, unread = 0 }) {
  const rootRef = useRef(null);
  const rows = React.useMemo(() => Array.from({ length: count - unread }, (_, i) => ({ id: `r${unread + i}` })), [count, unread]);
  return <div data-testid="scroll-host"><div ref={rootRef}><ul><LongRows {...{ rows, place, draw, rest, before, openAt, rootRef, unread, drawUnread }} /></ul></div></div>;
}
const awake = () => [...document.querySelectorAll('[data-awake]')].map((row) => Number(row.dataset.rowAt));
const scrollTo = (top) => act(() => { scrolled = top; document.querySelector('[data-testid="scroll-host"]').dispatchEvent(new Event('scroll')); });

describe('LongRows', () => {
  it('a short page is drawn whole', () => {
    render(<Page count={150} />);
    expect(awake()).toHaveLength(150);
  });

  it('a long one is there whole, and drawn in full near the window, wherever that is', () => {
    render(<Page count={3656} />);
    expect(document.querySelectorAll('[data-row-at]')).toHaveLength(3656);
    expect([awake()[0], awake().length]).toEqual([0, 264]);
    draw.mockClear();
    scrollTo(20000);
    expect(awake()[0]).toBeLessThanOrEqual(1850);
    expect(awake().at(-1)).toBeGreaterThanOrEqual(2259);
    expect(awake().length).toBeLessThan(480);
    // Only what came into the range is drawn again.
    draw.mockClear();
    scrollTo(20300);
    expect(draw.mock.calls.length).toBeLessThanOrEqual(48);
  });

  it('rows still to be read hold their places above, and the rows read stay the same elements as those come', () => {
    const { rerender } = render(<Page count={1000} unread={400} openAt="r500" />);
    const row = document.querySelector('[data-look-id="r500"]');
    const all = () => [...document.querySelectorAll('[data-row-at]')].map((el) => Number(el.dataset.rowAt));
    expect(document.querySelectorAll('[data-unread]')).toHaveLength(400);
    expect(row.dataset.rowAt).toBe('500');
    for (const unread of [200, 0]) {
      rerender(<Page count={1000} unread={unread} openAt="r500" />);
      expect(all()).toEqual(Array.from({ length: 1000 }, (_, i) => i));
      expect(document.querySelector('[data-look-id="r500"]')).toBe(row);
    }
  });

  it('the row that has focus, and the one the page opens at, stay drawn', () => {
    render(<Page count={1000} openAt="r500" />);
    expect(awake()).toContain(500);
    document.querySelector('[data-row-at="3"] button').focus();
    scrollTo(5000);
    expect(awake()).toContain(3);
    expect(document.activeElement.textContent).toBe('r3');
  });
});

it('firstThat finds the place in few looks', () => {
  const nodes = Array.from({ length: 1000 }, (_, top) => ({ getBoundingClientRect: vi.fn(() => ({ top })) }));
  expect(firstThat(nodes, (row) => row.top >= 700)).toBe(700);
  expect(nodes.filter((node) => node.getBoundingClientRect.mock.calls.length).length).toBeLessThan(12);
  expect(firstThat(nodes, () => false)).toBe(1000);
});
