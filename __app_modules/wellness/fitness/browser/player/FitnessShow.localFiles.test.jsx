import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';

// A show from the household's own files: its id is a folder path and nothing
// about it comes from Plex.
beforeAll(() => {
  if (!global.ResizeObserver) {
    global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
});

vi.mock('@/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), sampled: vi.fn() };
  return { default: () => ({ ...log, child: () => log }) };
});
vi.mock('@mantine/core', () => ({ LoadingOverlay: () => null, Alert: ({ children }) => <div>{children}</div> }));
const mockCtx = {
  setMusicAutoEnabled: vi.fn(), setCurrentMedia: vi.fn(), nomusicLabels: [],
  fitnessConfiguration: { locks: {} }, governedLabels: [], governedTypes: [], plexConfig: {},
};
vi.mock('../context/FitnessContext.jsx', () => ({ useFitness: () => mockCtx, useFitnessSelector: (select) => select(mockCtx) }));
vi.mock('@/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(), DaysideMediaPath: (p) => p, DaysideImagePath: (p) => p,
  ContentDisplayUrl: (id) => `display:${id}`, normalizeImageUrl: (u) => u || '',
}));
vi.mock('@/lib/kioskEnv.js', () => ({ isKioskEnv: () => false }));
vi.mock('../identity/useIdentity.js', () => ({
  useIdentity: () => ({ registerUnlock: vi.fn(), clearUnlock: vi.fn(), unlockState: 'idle', unlockedUser: null, activeLock: null }),
}));

import { DaysideAPI } from '@/lib/api.mjs';
import { parseFitnessUrl } from '../hooks/fitness/useFitnessUrlParams.js';
import FitnessShow from './FitnessShow.jsx';

const FOLDER = 'video/workouts/sea legs';
const EPISODE = `files:${FOLDER}/01-cast-off.mp4`;

afterEach(() => vi.unstubAllGlobals());

it('opens by folder path and plays from the files source, asking Plex for nothing', async () => {
  const fetchSpy = vi.fn(async () => ({ ok: false, json: async () => ({}) }));
  vi.stubGlobal('fetch', fetchSpy);
  DaysideAPI.mockImplementation(async (url) => (url.includes('/playable') ? {
    info: { type: 'show', title: 'Sea Legs', labels: [] },
    parents: null,
    items: [{
      id: EPISODE, label: 'Cast Off', type: 'episode', itemIndex: 1, duration: 60, image: 'cast-off.jpg',
      grandparentId: `files:${FOLDER}`, grandparentTitle: 'Sea Legs', play: { contentId: EPISODE, files: `${FOLDER}/01-cast-off.mp4` },
    }],
  } : { episodes: {} }));
  const setFitnessPlayQueue = vi.fn();
  const { container } = render(<FitnessShow showId={`files:${FOLDER}`} setFitnessPlayQueue={setFitnessPlayQueue} onPlay={vi.fn()} onBack={() => {}} />);
  await waitFor(() => expect(container.querySelector('[data-testid="play-episode-button"]')).toBeTruthy());
  expect(DaysideAPI.mock.calls[0][0]).toBe('/api/v1/fitness/show/video%2Fworkouts%2Fsea%20legs/playable');

  const button = container.querySelector('[data-testid="play-episode-button"]');
  fireEvent.pointerDown(button);
  if (!setFitnessPlayQueue.mock.calls.length) fireEvent.click(button);
  const [queued] = setFitnessPlayQueue.mock.calls[0][0];
  expect(queued).toMatchObject({
    contentId: EPISODE, title: 'Cast Off', show: 'Sea Legs', image: 'cast-off.jpg',
    mediaUrl: '/api/v1/stream/files:video/workouts/sea%20legs/01-cast-off.mp4', showImage: `display:files:${FOLDER}`,
  });
  expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes('plex'))).toEqual([]);
});

it('opens an installed starter show by its whole id and queues its episode', async () => {
  const show = 'starter:fitness/drills';
  const episode = `${show}/s01/e01`;
  DaysideAPI.mockClear();
  DaysideAPI.mockImplementation(async (url) => (url.includes('/playable') ? {
    info: { type: 'show', title: 'Drills', labels: [] },
    parents: { [`${show}/s01`]: { index: 1, title: 'Block 1', thumbnail: '/block-1.png', type: 'season' } },
    items: [{
      id: episode, label: 'Drill 1', type: 'episode', itemIndex: 1, duration: 60, image: 'drill.png',
      parentId: `${show}/s01`, parentIndex: 1, parentTitle: 'Block 1',
      grandparentId: show, grandparentTitle: 'Drills', play: { contentId: episode, starter: episode },
    }],
  } : { episodes: {} }));
  const setFitnessPlayQueue = vi.fn();
  const { container } = render(<FitnessShow showId={show} setFitnessPlayQueue={setFitnessPlayQueue} onPlay={vi.fn()} onBack={() => {}} />);
  await waitFor(() => expect(container.querySelector('[data-testid="play-episode-button"]')).toBeTruthy());
  expect(DaysideAPI.mock.calls[0][0]).toBe('/api/v1/fitness/show/starter%3Afitness%2Fdrills/playable');
  const button = container.querySelector('[data-testid="play-episode-button"]');
  fireEvent.pointerDown(button);
  if (!setFitnessPlayQueue.mock.calls.length) fireEvent.click(button);
  const [queued] = setFitnessPlayQueue.mock.calls[0][0];
  expect(queued).toMatchObject({
    id: episode, contentId: episode, mediaUrl: `/api/v1/stream/${episode}`,
    showId: show, showImage: `display:${show}`, seasonImage: '/block-1.png', launchContext: { type: 'show', id: show },
  });
});

it('shows the season with the show poster it was given', async () => {
  const season = (index) => ({ parentId: `files:${FOLDER}/season-${index}`, parentIndex: index, parentTitle: `Season ${index}`, parentThumb: '/poster.jpg' });
  DaysideAPI.mockImplementation(async (url) => (url.includes('/playable') ? {
    info: { type: 'show', title: 'Sea Legs', labels: [] },
    parents: Object.fromEntries([1, 2].map((index) => [`files:${FOLDER}/season-${index}`, { index, title: `Season ${index}`, thumbnail: '/poster.jpg', type: 'season' }])),
    items: [1, 2].map((index) => ({
      id: `files:${FOLDER}/0${index}.mp4`, label: `Video ${index}`, type: 'episode', itemIndex: 1, duration: 60, ...season(index),
      grandparentId: `files:${FOLDER}`, grandparentTitle: 'Sea Legs', play: { contentId: `files:${FOLDER}/0${index}.mp4` },
    })),
  } : { episodes: {} }));
  const { container } = render(<FitnessShow showId={`files:${FOLDER}`} setFitnessPlayQueue={vi.fn()} onPlay={vi.fn()} onBack={() => {}} />);
  await waitFor(() => expect(container.querySelectorAll('.season-item')).toHaveLength(2));
  const second = container.querySelectorAll('.season-item')[1];
  fireEvent.pointerDown(second);
  fireEvent.click(second);
  await waitFor(() => expect(container.querySelector('.season-info .info-image')?.getAttribute('src')).toBe('/poster.jpg'));
});

it('reads a folder path back out of the address bar', () => {
  expect(parseFitnessUrl('/fitness/show/video/workouts/sea%20legs', new URLSearchParams()).id).toBe(FOLDER);
  expect(parseFitnessUrl('/fitness/show/100%', new URLSearchParams()).id).toBe('100%');
  expect(parseFitnessUrl('/fitness/show/12345', new URLSearchParams()).id).toBe('12345');
});
