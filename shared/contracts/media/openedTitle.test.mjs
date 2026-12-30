import { describe, expect, it } from 'vitest';
import { asOpened, titleFields, titleIdOf } from './openedTitle.mjs';

const title = { contentId: 'shelf:series', id: 'shelf:series', guid: 'g1', title: 'Garden Tales', unopened: true, listId: 'query:garden' };
const part = { id: 'shelf:part-3', title: 'The Pond', duration: 1200, format: 'video', mediaUrl: '/v', showId: 'shelf:series', showTitle: 'Garden Tales' };

describe('a title that was opened', () => {
  it('is the part it was opened to, and keeps the title it came from', () => {
    expect(asOpened(title, part)).toEqual({
      contentId: 'shelf:part-3', id: 'shelf:part-3', openedFrom: 'shelf:series', guid: 'g1', listId: 'query:garden',
      title: 'The Pond', duration: 1200, format: 'video', showId: 'shelf:series', showTitle: 'Garden Tales',
    });
  });
  it('is only itself when it is its own part, as a film is', () => {
    const film = asOpened(title, { id: 'shelf:series', title: 'Garden Tales' });
    expect(film).toMatchObject({ contentId: 'shelf:series' });
    expect(film).not.toHaveProperty('openedFrom');
    expect(film).not.toHaveProperty('unopened');
  });
  it('gets no address: that is asked for when it plays', () => {
    expect(asOpened(title, part)).not.toHaveProperty('mediaUrl');
  });
  it('stays as it was when the part has no full id, or it was not waiting', () => {
    expect(asOpened(title, { id: '33' })).toBe(title);
    expect(asOpened(title, null)).toBe(title);
    const other = { contentId: 'shelf:x' };
    expect(asOpened(other, part)).toBe(other);
  });
  it('is one visit before and after', () => {
    expect(titleIdOf(title)).toBe('shelf:series');
    expect(titleIdOf(asOpened(title, part))).toBe('shelf:series');
    expect(titleIdOf(null)).toBe(null);
  });
  it('is copied with both facts', () => {
    expect(titleFields(title)).toEqual({ unopened: true });
    expect(titleFields(asOpened(title, part))).toEqual({ openedFrom: 'shelf:series' });
    expect(titleFields({ openedFrom: 7 })).toEqual({});
  });
});
