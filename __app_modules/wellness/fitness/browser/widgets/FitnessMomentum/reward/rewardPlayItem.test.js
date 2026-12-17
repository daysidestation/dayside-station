import { describe, it, expect } from 'vitest';
import { rewardPlayItem, splitContentId } from './rewardPlayItem.js';

const claim = {
  childId: 'child-a', schoolDay: '2026-12-16', setId: 'shorts', episodeId: 'cat:e1',
  title: 'The First Short', thumbnail: null, duration: 480,
  claimedAt: 1, periodEndsAt: 2, completedAt: null, forfeitedAt: null,
};

describe('rewardPlayItem', () => {
  it('builds the queue item the player governs and reports: reward.childId and contentId', () => {
    const item = rewardPlayItem(claim, 'child-a');
    expect(item).toEqual({
      id: 'e1',
      contentId: 'cat:e1',
      contentSource: 'cat',
      type: 'episode',
      title: 'The First Short',
      videoUrl: expect.stringMatching(/api\/v1\/play\/cat\/e1$/),
      image: expect.stringMatching(/api\/v1\/display\/cat\/e1$/),
      duration: 480,
      labels: [],
      reward: { childId: 'child-a', schoolDay: '2026-12-16' },
    });
  });

  it('keeps everything after the first colon as the local id', () => {
    expect(rewardPlayItem({ ...claim, episodeId: 'cat:a:b' }, 'child-a')).toMatchObject({ id: 'a:b', contentSource: 'cat', contentId: 'cat:a:b' });
  });

  it('returns null for a claim it cannot play', () => {
    expect(rewardPlayItem(null, 'child-a')).toBeNull();
    expect(rewardPlayItem({ ...claim, episodeId: 'no-source' }, 'child-a')).toBeNull();
    expect(rewardPlayItem({ ...claim, episodeId: '' }, 'child-a')).toBeNull();
    expect(rewardPlayItem(claim, '')).toBeNull();
  });
});

describe('splitContentId', () => {
  it('splits at the first colon; anything without both halves is null', () => {
    expect(splitContentId('cat:e1')).toEqual({ source: 'cat', localId: 'e1' });
    expect(splitContentId('cat:a:b')).toEqual({ source: 'cat', localId: 'a:b' });
    for (const bad of ['no-source', ':e1', 'cat:', '', null, 7]) expect(splitContentId(bad)).toBeNull();
  });
});
