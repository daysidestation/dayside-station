import { expect, it, vi } from 'vitest';
import { createFleetStore, LOST_DOCUMENT_MS } from './fleetStore.js';
import { documentOf } from './openDocument.js';
import { readingActivity } from './openDocument.testkit.js';

const of = (...activities) => documentOf({ activities });

it('reads the pages, the article and the view of the open document', () => {
  expect(of(readingActivity({ pages: [90, 91], label: 'Kaziranga', next: 'Lost Giants', zoom: 1.5, layout: 'double' }))).toEqual({
    activityId: 'r', contentId: 'komga:1', title: 'Magazine', pages: { first: 90, last: 91 }, pageCount: 128,
    label: 'Kaziranga', next: 'Lost Giants', zoom: 1.5, x: 0.5, y: 0.5, fit: 'page', layout: 'double',
    actions: ['turn', 'goTo', 'zoom', 'fit', 'pan', 'view', 'layout', 'close', 'move'],
  });
});

it('lists no buttons for somebody who may not control the screen', () => {
  expect(of(readingActivity({ actions: null })).actions).toEqual([]);
});

it('is null for reading a remote cannot work, for other activities and for none', () => {
  const lesson = { ...readingActivity(), contexts: [] };
  expect(of(lesson, { id: 'm', schema: 'media.playback', version: 1, payload: {} })).toBeNull();
  expect(of()).toBeNull();
  expect(documentOf(undefined)).toBeNull();
});

it('takes the focused one of two', () => {
  const behind = { ...readingActivity({ id: 'b', workId: 'komga:2' }), primary: false, focused: false };
  expect(of(behind, readingActivity()).contentId).toBe('komga:1');
});

it('keeps one object while nothing in the document changed, and a session says nothing of its pages', () => {
  const store = createFleetStore();
  const read = () => documentOf({ activities: [readingActivity()] });
  store.receive({ deviceId: 'mac', ts: '2026-12-26T12:00:00.000Z', snapshot: { sessionId: 's', state: 'paused', position: 0,
    currentItem: { contentId: 'komga:1', title: 'Magazine', format: 'readable_paged' } } });
  expect(store.getDocument('mac')).toBeUndefined();
  store.receiveDocument('mac', read());
  const open = store.getDocument('mac');
  store.receiveDocument('mac', read());
  expect(store.getDocument('mac')).toBe(open);
  store.receiveDocument('mac', null);
  expect(store.getDocument('mac')).toBeNull();
  store.reset();
});

it('stands for a while after a lost read, not after a refusal', () => {
  vi.useFakeTimers();
  try {
    const store = createFleetStore();
    const open = documentOf({ activities: [readingActivity()] });
    store.receiveDocument('mac', open);
    store.loseDocument('mac');
    vi.advanceTimersByTime(LOST_DOCUMENT_MS - 1);
    store.loseDocument('mac');
    expect(store.getDocument('mac')).toBe(open);
    vi.advanceTimersByTime(1);
    expect(store.getDocument('mac')).toBeUndefined();

    store.receiveDocument('mac', open);
    store.loseDocument('mac');
    store.receiveDocument('mac', open);
    vi.advanceTimersByTime(LOST_DOCUMENT_MS);
    expect(store.getDocument('mac')).toBe(open);
    store.receiveDocument('mac', undefined);
    expect(store.getDocument('mac')).toBeUndefined();
    store.reset();
  } finally {
    vi.useRealTimers();
  }
});
