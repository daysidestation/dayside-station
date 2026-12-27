import { expect, it } from 'vitest';
import { documentOf } from './openDocument.js';
import { readingActivity } from './openDocument.testkit.js';

const of = (...activities) => documentOf({ activities });

it('reads the pages, the article and the view of the open document', () => {
  expect(of(readingActivity({ pages: [90, 91], label: 'Kaziranga', next: 'Lost Giants', zoom: 1.5, layout: 'double' }))).toEqual({
    activityId: 'r', contentId: 'komga:1', title: 'Magazine', pages: { first: 90, last: 91 }, pageCount: 128,
    label: 'Kaziranga', next: 'Lost Giants', zoom: 1.5, fit: 'page', layout: 'double',
    actions: ['turn', 'goTo', 'zoom', 'fit', 'pan', 'layout', 'close', 'move'],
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
