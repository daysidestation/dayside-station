import { expect, it } from 'vitest';
import { historyReducer, initialHistory } from './historyState.js';

const a = { from: '2024-12-01', to: '2024-12-31' };
const b = { from: '2023-12-01', to: '2023-12-31' };

it('keeps comparison while zooming and restoring', () => {
  const s = historyReducer({ ...initialHistory, compare: b }, { type: 'focus', range: a });
  expect(historyReducer(s, { type: 'wider' })).toMatchObject({ focus: null, compare: b });
  expect(historyReducer(s, { type: 'reset' })).toEqual(initialHistory);
});

it('snapshots ranges and changes inspection without growing the zoom stack', () => {
  const range = { ...a };
  const expanded = historyReducer(initialHistory, { type: 'expand', expanded: true });
  const focused = historyReducer(expanded, { type: 'focus', range });
  const compared = historyReducer(focused, { type: 'compare', range: b });
  const pinned = historyReducer(compared, { type: 'pin', range });
  range.from = b.from;
  expect(pinned).toEqual({ ...compared, focus: a, pinned: a, compare: b, expanded: true });
  expect(compared.pinned).toBeNull();
  expect(historyReducer(pinned, { type: 'focus', range: a })).toEqual(pinned);
  const closer = historyReducer(pinned, { type: 'focus', range: { ...a, to: a.from } });
  expect(closer.pinned).toBeNull();
  expect(historyReducer(closer, { type: 'wider' })).toEqual(compared);
  expect(historyReducer(compared, { type: 'compare', range: null })).toEqual(focused);
  expect(historyReducer(expanded, { type: 'expand', expanded: false })).toEqual(initialHistory);
});
