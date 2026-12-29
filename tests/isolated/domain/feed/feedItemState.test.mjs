import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  applyFeedStateAction,
  canonicalizeFeedUrl,
  feedStateKey,
  normalizeFeedItem,
} from "../../../../__app_modules/media/feed/server/domain/feedItem.mjs";

describe('normalized feed item identity and state', () => {
  test('canonical URLs remove tracking without changing meaningful query params', () => {
    expect(canonicalizeFeedUrl('https://EXAMPLE.com/story/?utm_source=rss&id=7#top'))
      .toBe('https://example.com/story?id=7');
  });

  test('the same story shares a state key across modes and source IDs', () => {
    const reader = feedStateKey({ id: 'reader-1', link: 'https://example.com/story?utm_medium=rss' });
    const headline = feedStateKey({ id: 'headline-9', link: 'https://example.com/story/' });
    expect(reader).toBe(headline);
  });

  test('reader items retain legacy aliases while exposing the normalized contract', () => {
    const item = normalizeFeedItem(
      { id: 'reader-1', source: 'freshrss', title: 'Story', link: 'https://example.com/story', isRead: true },
      { origin: 'reader', nowMs: Date.parse('2026-08-24T00:00:00.000Z') },
    );
    expect(item.source).toBe('freshrss');
    expect(item.sourceInfo.type).toBe('freshrss');
    expect(item.origins).toContain('reader');
    expect(item.state.isRead).toBe(true);
    expect(item.link).toBe('https://example.com/story');
    expect(item.state.readAt).toBe('2026-08-24T00:00:00.000Z');
  });

  test('the same facts from two providers give the same capabilities and origins (SD06.5)', () => {
    const nowMs = Date.parse('2026-08-24T00:00:00.000Z');
    const facts = { title: 'Clip', link: 'https://example.com/clip', meta: { playable: true, videoId: 'abc' } };
    const [one, two] = ['freshrss', 'otherreader'].map(source => normalizeFeedItem({ ...facts, id: 'x', source }, { origin: 'reader', nowMs }));
    expect(two.capabilities).toEqual(one.capabilities);
    expect(two.origins).toEqual(one.origins);
    expect(two.stateKey).toBe(one.stateKey);
    expect(one.capabilities.play).toBe(true);
    expect(two.source).toBe('otherreader');
    // With no source named, no provider is assumed.
    expect(normalizeFeedItem({ id: 'x' }, { origin: 'reader', nowMs }).source).toBe('feed');
  });

  test.each([
    ['a content ID', { id: 'readalong:1', source: 'readalong', contentId: 'readalong:1' }, true],
    ['an ID of its own source', { id: 'plex:7', source: 'plex', meta: { playable: true } }, true],
    ['a video behind an article', { id: 'reddit:7', source: 'reddit', meta: { playable: true, youtubeId: 'abc' } }, true],
    ['a playable mark with no ID', { source: 'plex', meta: { playable: true } }, false],
    ['a capability the source claims', { id: 'x', source: 'other', capabilities: { play: true } }, false],
  ])('play is offered for %s: %#', (_name, item, play) => {
    expect(normalizeFeedItem(item, { nowMs: 1 }).capabilities.play).toBe(play);
  });

  test('a field that is not part of an item stops at the boundary, and the link alias stays', () => {
    const item = normalizeFeedItem({ id: 'x', source: 'other', link: 'https://example.com/a', body: 'Text', feedTitle: 'Feed', categories: ['raw'], _seen: true }, { nowMs: 1 });
    expect(item).toMatchObject({ body: 'Text', feedTitle: 'Feed', link: 'https://example.com/a' });
    expect(item).not.toHaveProperty('categories');
    expect(item).not.toHaveProperty('_seen');
  });

  test('stored keys of reader articles do not move', () => {
    const key = feedStateKey({ id: 'tag:1', sourceType: 'freshrss' });
    expect(normalizeFeedItem({ id: 'tag:1', source: 'freshrss' }, { origin: 'reader', nowMs: 1 }).stateKey).toBe(key);
    expect(key).toBe('feed:' + crypto.createHash('sha256').update('freshrss:tag:1').digest('hex').slice(0, 32));
  });

  test('fallback IDs and read timestamps use the caller-supplied operation time', () => {
    const nowMs = Date.parse('2026-08-24T00:00:00.123Z');
    const item = normalizeFeedItem(
      { isRead: true },
      { nowMs },
    );
    expect(item.id).toBe(`feed:${nowMs}`);
    expect(item.state.readAt).toBe('2026-08-24T00:00:00.123Z');
  });

  test('normalization and state changes reject an implicit clock', () => {
    expect(() => normalizeFeedItem({ id: 'reader-1' })).toThrow('nowMs is required');
    expect(() => applyFeedStateAction(null, 'read')).toThrow('now is required');
  });

  test('read, save, and archive remain independent and reversible', () => {
    const read = applyFeedStateAction(null, 'read', '2026-08-24T00:00:00.000Z');
    const saved = applyFeedStateAction(read, 'save', '2026-08-24T00:01:00.000Z');
    const archived = applyFeedStateAction(saved, 'archive', '2026-08-24T00:02:00.000Z');
    const restored = applyFeedStateAction(archived, 'unarchive', '2026-08-24T00:03:00.000Z');
    expect(restored).toMatchObject({ isRead: true, isSaved: true, isArchived: false });
  });
});
