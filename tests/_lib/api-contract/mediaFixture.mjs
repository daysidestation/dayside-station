import { ContentFilterReview } from '../../../__app_modules/media/media-library/server/application/content-filter/usecases/ContentFilterReview.mjs';
import { REVIEW_ROWS_VERSION } from '../../../__app_modules/media/media-library/server/domain/content-filter/reviewRowsVersion.mjs';
import { MediaSourceHealer } from '../../../__app_modules/media/media-library/server/application/MediaSourceHealer.mjs';
import { Readable } from 'node:stream';
import { createMediaRouter } from '../../../__app_modules/media/media-library/server/api/media.mjs';
import { createMediaHouseRouter } from '../../../__app_modules/media/media-library/server/api/mediaHouse.mjs';
import { createHouseholdPlaylistsRouter } from '../../../__app_modules/media/media-library/server/api/householdPlaylists.mjs';
import { createContentFilterRouter } from '../../../__app_modules/media/media-library/server/api/contentFilter.mjs';
import { createLocalRouter } from '../../../__app_modules/media/media-library/server/api/local.mjs';
import { createStreamRouter } from '../../../__app_modules/media/media-library/server/api/stream.mjs';
import { createTrackRouter } from '../../../__app_modules/media/media-library/server/api/track.mjs';
import { createProvenanceRouter } from '../../../__app_modules/media/media-library/server/api/provenance.mjs';
import { createMediaSourceRouter } from '../../../__app_modules/media/media-library/server/api/mediaSource.mjs';
import { MediaQueueService } from '../../../__app_modules/media/media-library/server/application/MediaQueueService.mjs';
import { MediaQueue } from '../../../__app_modules/media/media-library/server/domain/entities/MediaQueue.mjs';
import { ScreenRegistryService } from '../../../__app_modules/media/media-library/server/application/ScreenRegistryService.mjs';
import { LocalMediaCatalogService } from '../../../__app_modules/media/media-library/server/application/LocalMediaCatalogService.mjs';
import { ContentFilterClips } from '../../../__app_modules/media/media-library/server/application/content-filter/usecases/ContentFilterClips.mjs';
import { FilesystemReviewClipStore } from '../../../__app_modules/media/media-library/server/adapters/persistence/FilesystemReviewClipStore.mjs';

export const mediaOwner = '__app_modules/media/media-library';
export const mediaActions = ['media.read', 'media.write', 'media-source.write', 'local.read', 'local.write', 'stream.read', 'content-filter.read', 'content-filter.write', 'track.read', 'provenance.read'];

export function mountMediaFixture(app, { dir, listManagementService }) {
  const effects = { saves: [], broadcasts: [], rebuilds: 0, resourceOpens: 0, heals: [], verdicts: [] };
  const queue = new Map();
  const logger = {};
  const mediaQueueService = new MediaQueueService({
    defaultHouseholdId: 'home', logger, newQueueId: () => 'q1',
    queueStore: { load: home => queue.has(home) ? new MediaQueue(structuredClone(queue.get(home))) : null,
      save: (value, home) => { const snapshot = structuredClone(value); queue.set(home, snapshot); effects.saves.push(snapshot); } },
  });
  let screens = { screens: {}, aliases: {} };
  const screenRegistry = new ScreenRegistryService({
    store: { load: async () => structuredClone(screens), save: async state => { screens = structuredClone(state); } },
    configuredScreens: { list: () => [] }, routines: { targeting: async () => [] },
    clock: { now: () => Date.parse('2026-01-01T12:00:00Z') }, logger,
  });
  const media = createMediaRouter({ mediaQueueService, createMediaQueue: props => new MediaQueue(props),
    mediaSurfaceConfig: { get: () => ({ browse: [] }) }, mediaQueueEvents: { changed: (...args) => effects.broadcasts.push(args) }, logger });
  media.use(createHouseholdPlaylistsRouter({ listManagementService, logger }));
  media.use(createMediaHouseRouter({ screenRegistry, logger, householdExists: home => home === 'home' }));
  const bytes = Buffer.from('synthetic audio');
  const resource = { size: bytes.length, mimeType: 'audio/mpeg', mtimeMs: 1000,
    open: ({ start = 0, end = bytes.length - 1 } = {}) => { effects.resourceOpens++; return Readable.from(bytes.subarray(start, end + 1)); } };
  const getResource = path => path ? { kind: 'found', resource } : { kind: 'invalid_path' };
  const localMediaCatalog = new LocalMediaCatalogService({ source: {
    getRoots: () => [{ path: 'music', label: 'Music', mediaType: 'audio' }], getList: () => [], search: () => [],
    clearCache: () => { effects.rebuilds++; },
  } });
  const mediaSourceHealer = new MediaSourceHealer({
    sourceProbe: { probe: async id => ({ state: 'readable', path: '/synthetic/' + id + '.mp4', ok: true }) },
    hostHealer: { heal: async path => { effects.heals.push(path); return { ok: true, mode: '644', cacheRefreshed: true, chmodApplied: false, readable: true, siblingsFixed: 0 }; } },
    clock: () => 1, logger,
  });
  const clips = new ContentFilterClips({ store: new FilesystemReviewClipStore({ mediaDir: dir }),
    rowsOf: async () => [{ in: 100, out: 101 }], logger });
  const raw = { title: 'Morning Film', cues: [] };
  let refined = { title: raw.title, certification: { level: 'machine' },
    cues: [{ id: 'va1', type: 'mute', category: 'language/profanity', label: 'word', in: 1, out: 2 }] };
  let override = { contentId: 'plex:42' };
  const jobs = { busyWriting: async () => false, heldRemotely: async () => false, audit: async () => {},
    record: async () => ({ runs: [], audit: { ok: true, digest: 'fixture-audit', rowsVersion: REVIEW_ROWS_VERSION,
      rows: [{ id: 'cue:va1', in: 1, out: 2, effect: 'mute', acts: true }] } }) };
  const contentFilterReview = new ContentFilterReview({
    contentFilterRepository: { getEdl: async () => raw, getRefinedEdl: async () => refined,
      getOverride: async () => structuredClone(override), saveOverride: async (_key, value) => { override = structuredClone(value); },
      saveRefinedEdl: async (_raw, value) => { refined = structuredClone(value); },
      appendReviewHistory: async (_key, entry) => effects.verdicts.push(entry), getProfile: async () => ({}) },
    jobs, digestOf: async () => 'fixture-audit', logger, clock: () => new Date('2026-01-01T12:00:00Z'),
  });
  const mounts = {
    media,
    local: createLocalRouter({ localMediaCatalog, getLocalMediaResource: { execute: getResource }, getLocalMediaThumbnail: {}, logger }),
    stream: createStreamRouter({ getContentMediaResource: { execute: ({ type, itemPath, id }) => getResource(type === 'readalong' ? itemPath : id) }, logger }),
    track: createTrackRouter({ trackExtras: { lyrics: async () => ({ kind: 'found', synced: true, lines: [{ ms: 0, text: 'Morning' }], provider: 'plex' }) }, logger }),
    provenance: createProvenanceRouter({ getTitleProvenance: { execute: async () => null }, logos: { open: () => null }, logger }),
    'media-source': createMediaSourceRouter({ mediaSourceHealer, clock: () => 1, logger }),
    'content-filter': createContentFilterRouter({ getContentFilter: { execute: async () => ({ edl: null }) },
      contentFilterClips: clips, contentFilterScenes: {}, contentFilterLibrary: { startFilm() {}, plexMovies() {}, invalidate() {} },
      contentFilterReview,
      jobs, logger }),
  };
  for (const [mount, router] of Object.entries(mounts)) app.use('/api/v1/' + mount, router);
  return { effects, queue, screens: () => structuredClone(screens), review: () => structuredClone(override) };
}
