import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useFilledRows } from './useFilledRows.js';

const row = (id, lastPlayed = '2026-12-01 10:00:00', playedOn = 'fleet:tv') => ({ id, lastPlayed, playedOn });
const mine = (r) => r.playedOn === 'browser:me';

describe('useFilledRows, after its places were filled', () => {
  const filled = () => {
    const view = renderHook(({ rows, waiting }) => useFilledRows(rows, waiting, mine).map((r) => r.id), { initialProps: { rows: [row('a'), row('b')], waiting: 1 } });
    view.rerender({ rows: [row('c'), row('a'), row('b')], waiting: 0 });
    expect(view.result.current).toEqual(['a', 'b', 'c']);
    return view;
  };

  it('what the reader played again leads at once, and keeps the lead', () => {
    const view = filled();
    const rows = [row('b', '2026-12-01 11:00:00', 'browser:me'), row('c'), row('a')];
    view.rerender({ rows, waiting: 0 });
    expect(view.result.current).toEqual(['b', 'a', 'c']);
    view.rerender({ rows, waiting: 0 });
    expect(view.result.current).toEqual(['b', 'a', 'c']);
  });

  it('what somebody else played moves nothing', () => {
    const view = filled();
    view.rerender({ rows: [row('b', '2026-12-01 11:00:00'), row('c'), row('a')], waiting: 0 });
    expect(view.result.current).toEqual(['a', 'b', 'c']);
  });
});
