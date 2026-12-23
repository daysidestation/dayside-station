import { expect, it, vi } from 'vitest';
import { bareContentId, compoundContentId, contentPath, parseContentId } from './contentRef.js';
import { buildSuggestionPlayItem } from '../widgets/FitnessSuggestionsWidget/buildSuggestionPlayItem.js';
import { rewardPlayItem } from '../widgets/FitnessMomentum/reward/rewardPlayItem.js';
import { buildFitnessPath, parseFitnessUrl } from '../hooks/fitness/useFitnessUrlParams.js';

vi.mock('@/lib/api.mjs', () => ({ DaysideMediaPath: (p) => `/${p}` }));

const SHOW = 'starter:fitness/drills';
const EPISODE = `${SHOW}/s01/e01`;

it('keeps a starter id whole and never gives it another source', () => {
  expect(bareContentId(EPISODE)).toBe(EPISODE);
  expect(compoundContentId('files', EPISODE)).toBe(EPISODE);
  expect(contentPath('plex', EPISODE)).toBe(EPISODE);
  expect(parseContentId(EPISODE)).toEqual({ source: 'starter', localId: EPISODE });
});

it('treats every other id as before', () => {
  expect(bareContentId('plex:662027')).toBe('662027');
  expect(bareContentId(662027)).toBe('662027');
  expect(bareContentId('files:video/workouts/a')).toBe('video/workouts/a');
  expect(compoundContentId('plex', '662027')).toBe('plex:662027');
  expect(contentPath('files', 'video/a')).toBe('files/video/a');
  expect(parseContentId('files:video/a')).toEqual({ source: 'files', localId: 'video/a' });
  expect(parseContentId('662027')).toEqual({ source: 'plex', localId: '662027' });
});

it('reads a starter id back out of the address bar', () => {
  for (const [view, id] of [['show', SHOW], ['play', EPISODE], ['menu', 'starter:fitness']]) {
    expect(parseFitnessUrl(buildFitnessPath({ view, id }), new URLSearchParams())).toMatchObject({ view, id });
  }
});

it('plays a starter episode from a home card and from a reward', () => {
  const urls = { id: EPISODE, contentId: EPISODE, contentSource: 'starter', videoUrl: `/api/v1/play/${EPISODE}`, image: `/api/v1/display/${EPISODE}` };
  const card = buildSuggestionPlayItem({ contentId: EPISODE, showId: SHOW, title: 'Drill' });
  expect(card).toMatchObject({ ...urls, showId: SHOW, grandparentId: SHOW });
  expect(card).not.toHaveProperty('plex');
  expect(rewardPlayItem({ episodeId: EPISODE, schoolDay: '2026-01-05' }, 'child')).toMatchObject(urls);
});
