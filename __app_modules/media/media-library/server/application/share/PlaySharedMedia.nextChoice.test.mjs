// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { ShareRouter } from '../../../../../household/share/server/application/ShareRouter.mjs';
import { createShareSources } from '../../composition/shareSources.mjs';
import { WebMediaContentSource } from '../../../../../../__capabilities/playback/server/adapters/stream/WebMediaContentSource.mjs';
import { webMediaId } from '../../../../../../__capabilities/playback/server/domain/webMediaId.mjs';
import { PlaybackReadService } from '../../../../../../__capabilities/playback/server/application/services/PlaybackReadService.mjs';
import { PlaySharedMedia } from './PlaySharedMedia.mjs';
import { ShareJobs } from './ShareJobs.mjs';

const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
const PAGE = 'https://music.example/7', FILM = 'https://m.example/7.mp4', SONG = 'https://m.example/7.mp3';

/** The real share router, sources, `url:` source and play service; only the network and the library are made up. */
function station(has) {
  const web = new WebMediaContentSource({ lookup: {
    find: async (url) => (has.includes(url) ? { kind: 'media', format: 'video', title: 'Found', guess: 'f', mediaUrl: url } : { kind: 'none' }),
    cover: async () => ({ cover: null }), refuse: async () => {}, forgive() {},
  } });
  const library = { getItem: async (id) => ({ id, title: 'Clip', mediaUrl: '/clip', mediaType: 'video' }) };
  const contentCatalog = {
    getItem: async ({ source, localId }, _ref, options) => (source === 'url' ? web.getItem(`url:${localId}`, options) : library.getItem(`${source}:${localId}`)),
    progressNamespace: async () => 'x', describeItem: () => ({}),
  };
  const plays = new PlaybackReadService({
    contentCatalog, logger, choiceAfter: (id) => web.choiceAfter(id),
    contentIdResolver: { resolve: (id) => ({ source: id.slice(0, id.indexOf(':')), localId: id.slice(id.indexOf(':') + 1) }) },
    playResponseService: { getWatchState: async () => null, toPlayResponse: (item) => ({ id: item.id, title: item.title }) },
  });
  const sources = Object.values(createShareSources({
    fetcher: { fetch: async () => ({ kind: 'failed', reason: 'error' }) }, archive: { describe: async () => null }, probeImage: async () => true, metadata: {}, logger, web, immichWebUrl: null, resolveItem: library.getItem,
  })).filter((source) => ['Library item', 'Web video'].includes(source.label));
  const handler = new PlaySharedMedia({ jobs: new ShareJobs(), sources, screens: { load: async () => ({ ok: true }) }, notify: async () => {}, logger, schedule: () => {}, coverLoads: async () => true });
  return { router: new ShareRouter({ handlers: [handler], logger }), plays };
}
const play = async (plays, id, unplayable = false) => (await plays.resolve({ compoundId: id, unplayable })).body;

it('a library item that will not play is followed by the web choice sent with it, under the title sent', async () => {
  const { router, plays } = station([SONG]);
  await router.route({ text: PAGE, target: 'tv', play: ['immich:abc', `url:${FILM}`, `url:${SONG}`], details: { title: 'Seven' } });
  expect(await play(plays, 'immich:abc')).toEqual({ id: 'immich:abc', title: 'Clip' });
  expect(await play(plays, 'immich:abc', true)).toEqual({ id: webMediaId(FILM), title: 'Seven' });
  // Looking at the page again, with nothing sent to a screen, forgets nothing.
  await router.preview(PAGE, { play: ['immich:abc'], details: { title: 'Seven' } });
  expect((await play(plays, 'immich:abc', true)).id).toBe(webMediaId(FILM));
});

it('with nothing else to play, the item itself is asked for again', async () => {
  const { router, plays } = station([]);
  await router.route({ text: PAGE, target: 'tv', play: ['plex:7', `url:${FILM}`] });
  expect((await play(plays, 'plex:7', true)).id).toBe('plex:7');
  expect((await play(plays, 'plex:8', true)).id).toBe('plex:8');
});
