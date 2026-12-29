import { describe, expect, it, vi } from 'vitest';
import { ShareRouter } from '../../../../../household/share/server/application/ShareRouter.mjs';
import { ContentIdSharedSource } from '#adapters/content/media/share/ContentIdSharedSource.mjs';
import { WebSharedSource } from '#adapters/content/media/share/WebSharedSource.mjs';
import { webMediaId } from '../../../../../../__capabilities/playback/server/domain/webMediaId.mjs';
import { PlaySharedMedia } from './PlaySharedMedia.mjs';
import { ShareJobs } from './ShareJobs.mjs';

const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
const FILM = 'https://films.example/watch/7';
const MANY = 'https://films.example/all';
const NONE = 'https://news.example/story';
const settle = () => new Promise((done) => setTimeout(done, 5));

function build({ schedule = () => {}, clock = Date.now, coverLoads = async () => true } = {}) {
  const lookup = {
    find: vi.fn(async (url) => url === FILM ? { kind: 'media', title: 'Found', guess: 'f', author: 'Films', durationSec: 60 }
      : url === MANY ? { kind: 'several', title: 'Clips', choices: [{ url: FILM, title: 'One', cover: null }, { url: FILM + '8', title: 'Two', cover: null }] } : null),
    cover: vi.fn(async () => ({ cover: 'https://films.example/c.jpg', settled: true })),
    site: vi.fn(async () => ({ name: 'Film Co', icon: 'data:image/png;base64,aQ==' })),
  };
  const site = { label: 'Known', recognize: (u) => (u.includes('known.example') ? { provider: 'known', sourceId: 'k' } : null), preview: async () => ({ title: 'Known one' }), fetch: async () => ({ kind: 'failed', error: 'x' }), contentIdFor: () => 'known:k', streamContentId: () => 'known:k' };
  const content = { remember: vi.fn() };
  const load = vi.fn(async () => ({ ok: true }));
  const jobs = new ShareJobs({ clock });
  const handler = new PlaySharedMedia({
    jobs, logger, coverLoads, schedule, clock, screens: { load, stop: async () => {}, current: () => null }, notify: async () => {},
    streamPlayable: async () => true,
    sources: [site, new ContentIdSharedSource({ resolveItem: async (id) => (id === 'immich:mine' ? { title: 'Photo', mediaUrl: '/p' } : null), logger }), new WebSharedSource({ lookup, content })],
  });
  return { handler, router: new ShareRouter({ handlers: [handler], logger }), load, content, lookup, jobs };
}

describe('any web address', () => {
  it('plays under its own id, which outlives its media address', async () => {
    const { router, load } = build();
    expect(await router.preview(FILM, { features: ['queue'] })).toMatchObject({ kind: 'video', title: 'Found', channel: 'Films', durationSec: 60, thumbnail: 'https://films.example/c.jpg', contentId: webMediaId(FILM) });
    expect(await router.route({ text: FILM, target: 'tv' })).toMatchObject({ routed: true, summary: { provider: 'web' } });
    await settle();
    expect(load).toHaveBeenCalledWith('tv', expect.objectContaining({ play: webMediaId(FILM) }), expect.anything());
  });

  it('the scene names the website of the shared page, not where its file is kept', async () => {
    const { router, handler, lookup } = build();
    const page = 'https://www.music.example/play/7';
    const { summary } = await router.route({ text: page, target: 'tv', play: ['url:' + FILM] });
    expect((await handler.status(summary.jobId)).provenance).toEqual({ provider: 'web', siteName: 'Film Co', logo: 'data:image/png;base64,aQ==', accent: null });
    expect(lookup.site).toHaveBeenCalledWith(page);
    lookup.site.mockRejectedValue(new Error('down'));
    expect((await handler.status(summary.jobId)).provenance).toMatchObject({ siteName: 'music.example', logo: null });
  });

  it('cancels the scheduled site fallback on success and uses only the remaining wait for a slow site', async () => {
    let now = 10000;
    const cancel = vi.fn();
    const schedule = vi.fn(() => cancel);
    const { router, handler, lookup } = build({ schedule, clock: () => now });
    const { summary } = await router.route({ text: FILM, target: 'tv' });
    expect((await handler.status(summary.jobId)).provenance.siteName).toBe('Film Co');
    expect(schedule).toHaveBeenLastCalledWith(expect.any(Function), 2500);
    expect(cancel).toHaveBeenCalledOnce();

    now += 2000;
    lookup.site.mockReturnValue(new Promise(() => {}));
    schedule.mockImplementationOnce((finish) => { finish(); return cancel; });
    expect((await handler.status(summary.jobId)).provenance.siteName).toBe('films.example');
    expect(schedule).toHaveBeenLastCalledWith(expect.any(Function), 500);
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('a page with nothing to play is a note, for a preview and for a send', async () => {
    const { router, load } = build();
    expect(await router.preview(NONE)).toBeNull();
    expect(await router.route({ text: NONE, target: 'tv' })).toEqual({ routed: false, reason: 'not_castable' });
    expect(load).not.toHaveBeenCalled();
  });

  it('a site with its own source is never asked as a page, even written as url:', async () => {
    const { router, lookup } = build();
    expect(await router.preview('https://known.example/1', { play: ['url:https://known.example/2'] })).toMatchObject({ provider: 'known' });
    expect(lookup.find).not.toHaveBeenCalled();
  });

  it('several: a client that can ask gets them, one that cannot gets a note, and none is played', async () => {
    const { router, load } = build();
    expect(await router.preview(MANY, { features: ['choices'] })).toMatchObject({ kind: 'choices', title: 'Clips', choices: [{ title: 'One' }, { title: 'Two' }] });
    expect(await router.preview(MANY)).toBeNull();
    expect((await router.route({ text: MANY, target: 'tv' })).routed).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });
});

describe('what a mapping sends', () => {
  it('its ids are tried in order, and the answer says when none of them played', async () => {
    const { router, load } = build();
    expect(await router.preview(FILM, { play: ['immich:mine'] })).toMatchObject({ provider: 'immich', title: 'Photo' });
    // Someone else's library: the id means nothing here.
    expect(await router.preview(NONE, { play: ['immich:theirs'] })).toBeNull();
    expect(await router.preview(NONE, { play: ['immich:theirs', 'immich:mine'] })).not.toHaveProperty('missed');
    expect(await router.preview(FILM, { play: ['immich:theirs'] })).toMatchObject({ provider: 'web', missed: 1 });
    await router.route({ text: FILM, target: 'tv', play: ['immich:theirs', 'immich:mine'] });
    await settle();
    expect(load).toHaveBeenCalledWith('tv', expect.objectContaining({ play: 'immich:mine' }), expect.anything());
  });

  it('its details win over found ones, on the page and on the screen', async () => {
    const { router, content, jobs } = build();
    const details = { title: 'Mine', cover: 'https://a.example/c.jpg', durationSec: 5 };
    expect(await router.preview(FILM, { details })).toMatchObject({ title: 'Mine', thumbnail: details.cover, durationSec: 5, channel: 'Films' });
    const { summary } = await router.route({ text: FILM, target: 'tv', details });
    await settle();
    expect(content.remember).toHaveBeenCalledWith(FILM, details);
    expect(jobs.get(summary.jobId)).toMatchObject({ title: 'Mine', thumbnail: details.cover, channel: 'Films' });
  });

  it('a cover that does not load falls through, and a tab title counts after the page', async () => {
    const { router } = build({ coverLoads: async () => false });
    expect(await router.preview(FILM, { details: { cover: 'https://a.example/gone.jpg', tabTitle: 'Tab' } })).toMatchObject({ title: 'Found', thumbnail: 'https://films.example/c.jpg' });
  });
});
