import { it, expect, vi, beforeAll, afterEach } from 'vitest';
import { renderHook, render, fireEvent, act } from '@testing-library/react';


beforeAll(() => {
  if (!global.ResizeObserver) {
    global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
});

const logSpy = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => logSpy }) }));
vi.mock('@mantine/core', () => ({ LoadingOverlay: () => null, Alert: ({ children }) => <div>{children}</div> }));
const mockCtx = {
  setMusicAutoEnabled: vi.fn(), setCurrentMedia: vi.fn(), nomusicLabels: [],
  fitnessConfiguration: { locks: {} }, governedLabels: [], governedTypes: [], plexConfig: {},
};
vi.mock('../context/FitnessContext.jsx', () => ({ useFitness: () => mockCtx, useFitnessSelector: (select) => select(mockCtx) }));
vi.mock('@/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(),
  DaysideMediaPath: (p) => p,
  DaysideImagePath: (p) => `/api/v1/static/img/${p}`,
  ContentDisplayUrl: (id) => `display:${id}`,
  normalizeImageUrl: (u) => u || '',
}));
vi.mock('@/lib/kioskEnv.js', () => ({ isKioskEnv: () => false }));
vi.mock('../identity/useIdentity.js', () => ({
  __esModule: true,
  useIdentity: () => ({ registerUnlock: vi.fn(), clearUnlock: vi.fn(), unlockState: 'idle', unlockedUser: null, activeLock: null }),
}));

import { DaysideAPI } from '@/lib/api.mjs';
import FitnessMenu from '../nav/FitnessMenu.jsx';
vi.mock('../nav/FitnessModuleMenu.jsx', () => ({ default: () => null }));
import FitnessShow, { useDeniedShows } from './FitnessShow.jsx';

import { createFitnessRouter } from '../../server/api/fitness.mjs';
import * as contentScope from '../../server/application/contentScope.mjs';
import { FitnessConfigService } from '../../server/application/FitnessConfigService.mjs';

const unexpected = vi.hoisted(() => {
  const fail = vi.fn(() => { throw new Error('Unexpected I/O'); });
  vi.stubGlobal('fetch', fail);
  vi.stubGlobal('Audio', fail);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(fail);
  return fail;
});
afterEach(() => {
  vi.useRealTimers();
  DaysideAPI.mockReset();
  expect(unexpected).not.toHaveBeenCalled();
});

function get(url, menus, missing = false) {
  const item = (librarySectionID, type = 'show') => ({
    id: 'plex:' + type + librarySectionID, metadata: { type, librarySectionID },
  });
  const fitnessConfigService = Object.create(FitnessConfigService.prototype);
  fitnessConfigService.configProjection = { raw: () => ({ content_scope: { menus, show_libraries: [14, 17] } }) };
  const router = createFitnessRouter({ contentScope,
    fitnessConfigService: missing ? undefined : fitnessConfigService,
    fitnessContentService: { listMenu: async () => ({
      items: [
        item(8), item(14), item(17), item(8, 'collection'), item(undefined),
        // Only metadata.type is serialized. Both default to show in FitnessMenu.
        { id: 'plex:implicit', librarySectionID: 8 },
        { id: 'plex:top-level', type: 'collection', librarySectionID: 8 },
      ],
    }) },
    fitnessPlayableService: { getPlayableEpisodes: async () => ({ containerItem: item(8) }) },
    logger: { warn() {}, info() {}, error() {} },
  });
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); },
    };
    router.handle({ url, method: 'GET', query: { household: 'synthetic' } }, res, reject);
  });
}

it('menu mismatch', async () => {
  const menu = await get('/menu/1', [8, 14]);
  expect(menu.body.items.map(i => i.id)).toEqual(['plex:show14', 'plex:collection8']);
  expect((await get('/menu/1', false)).status).toBe(403);
  expect((await get('/menu/1', undefined, true)).status).toBe(403);
  expect(await get('/show/1/playable', [8, 14])).toMatchObject({ status: 403, body: { code: 'out_of_scope' } });
});

it('stale link', async () => {
  const onBack = vi.fn();
  DaysideAPI.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403, body: { code: 'out_of_scope' } }));
  vi.useFakeTimers();
  const config = { householdId: 'one', revision: 1 };
  const scope = renderHook(useDeniedShows, { initialProps: config });
  let deniedShows = scope.result.current;
  const select = async (showId) => {
    const view = render(<FitnessShow {...{ showId, deniedShows, onBack }} />);
    await act(async () => {});
    expect(view.getByText('This show is unavailable in Fitness.')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Back' }));
    view.unmount();
  };
  for (const id of ['plex:A', 'A', 'B', 'C']) await select(id);
  expect(onBack).toHaveBeenCalledTimes(4);
  expect(DaysideAPI).toHaveBeenCalledTimes(3);
  scope.rerender(config);
  expect(scope.result.current).toBe(deniedShows);
  config.householdId = 'two';
  scope.rerender(config);
  deniedShows = scope.result.current;
  await select('A');
  expect(DaysideAPI).toHaveBeenCalledTimes(4);
  DaysideAPI.mockRejectedValueOnce(Object.assign(new Error('Busy'), { status: 503 }));
  const view = render(<FitnessShow showId="D" deniedShows={deniedShows} />);
  await act(async () => {});
  view.unmount();
  await select('D');
  expect(DaysideAPI).toHaveBeenCalledTimes(6);
  config.revision++;
  scope.rerender(config);
  expect(scope.result.current.size).toBe(0);
  scope.result.current.add('A');
  scope.rerender({ ...config });
  expect(scope.result.current.size).toBe(0);
  scope.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('hides a denied menu show while preserving navigation', async () => {
  DaysideAPI.mockResolvedValueOnce({ content: { nav_items: [
    { type: 'collection', target: { collection_id: '1' } },
  ] } }).mockResolvedValueOnce({ items: [
    { type: 'show', id: 'plex:A', label: 'Denied' },
    { type: 'collection', id: 'plex:B', label: 'Browse' },
  ] });
  const menu = render(<FitnessMenu deniedShows={new Set(['A', 'B'])} />);
  await act(async () => {});
  expect(menu.queryByText('Denied')).toBeNull();
  expect(menu.getByText('Browse')).toBeTruthy();
  expect(DaysideAPI).toHaveBeenCalledTimes(2);
  menu.unmount();
});
