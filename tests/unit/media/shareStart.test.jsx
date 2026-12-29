// @vitest-environment dayside-dom
/**
 * Where a shared video starts, over the whole way it travels: the route the popout posts to, the share, the
 * command the screen is sent, the Player it opens, and the player's own start-time decision. Each part had its
 * own test and passed while a share sent at 95 s played from 0 on a screen with nothing open (2026-12-29).
 */
import React from 'react';
import express from 'express';
import request from 'supertest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShareRouter } from '../../../__app_modules/household/share/server/api/share.mjs';
import { sharedExtras } from '../../../__app_modules/household/share/server/application/sharedDetails.mjs';
import { ShareRouter } from '../../../__app_modules/household/share/server/application/ShareRouter.mjs';
import { sharePolicy } from '../../../__app_modules/household/share/server/domain/sharePolicy.mjs';
import { PlaySharedMedia } from '../../../__app_modules/media/media-library/server/application/share/PlaySharedMedia.mjs';
import { ShareJobs } from '../../../__app_modules/media/media-library/server/application/share/ShareJobs.mjs';
import { YouTubeSharedVideoSource } from '../../../__backend/src/1_adapters/content/media/youtube/YouTubeSharedVideoSource.mjs';
import { WebSocketContentAdapter } from '../../../__backend/src/1_adapters/devices/WebSocketContentAdapter.mjs';
import { shareQuery } from '../../../shared/contracts/media/shareRef.mjs';
import { __resetPlayerQueueOpRegistryForTests, getPlayerQueueOpRegistry } from '../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';

const log = vi.hoisted(() => ({ events: [] }));
vi.mock('../../../frontend/src/lib/logging/Logger.js', async (original) => {
  const make = () => Object.fromEntries([...['debug', 'info', 'warn', 'error', 'sampled'].map((level) => [level, (event, data) => { log.events.push({ event, data }); }]), ['child', () => make()]]);
  const actual = await original();
  return { ...actual, getLogger: make, default: make };
});
const answer = vi.hoisted(() => ({ info: null }));
vi.mock('../../../__capabilities/playback/browser/player/lib/api.js', async (original) => ({
  ...(await original()), fetchMediaInfo: vi.fn(async ({ contentId }) => ({ ...answer.info, id: contentId, contentId, assetId: contentId })),
}));
const api = vi.hoisted(() => ({ items: [] }));
vi.mock('../../../frontend/src/lib/api.mjs', async (original) => ({
  ...(await original()), DaysideAPI: vi.fn(async (path) => (/\/queue\//.test(path) ? { items: api.items } : {})),
}));
// The streaming library needs a real media stack: the same element, a video inside its shadow, without it.
vi.mock('dash-video-element', () => {
  if (!customElements.get('dash-video')) {
    customElements.define('dash-video', class extends HTMLElement {
      constructor() { super(); this.attachShadow({ mode: 'open' }).append(document.createElement('video')); }
    });
  }
  return { default: customElements.get('dash-video') };
});
import Player from '../../../__capabilities/playback/browser/player/Player.jsx';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const VIDEO = 'aqz-KE-bpKQ';
/** What `/play` answers while the video streams first, and once its file is here. */
const QUICK_START = { title: 'A film', mediaType: 'dash_video', format: 'dash_video', mediaUrl: `/api/v1/stream/youtube:${VIDEO}/manifest.mpd`, duration: 635 };
const FILE = { title: 'A film', mediaType: 'video', format: 'video', mediaUrl: '/api/v1/share/jobs/s000000000001/media', duration: 635 };

/** Posts a link to the route and answers what the screen was sent. */
async function sentFor(body) {
  let sent = null;
  const bus = { broadcast: async (_topic, envelope) => { sent = JSON.parse(JSON.stringify(envelope)); }, getTopicSubscriberCount: () => 1 };
  const screen = new WebSocketContentAdapter({ topic: 'homeline:den-tv', deviceId: 'den-tv' }, { wsBus: bus, logger: quiet });
  const info = vi.fn();
  const source = new YouTubeSharedVideoSource({ fetcher: { fetch: () => new Promise(() => {}) }, logger: quiet });
  source.playlist = async () => ({ title: 'A list', count: 2, items: ['aaaaaaaaaaa', 'bbbbbbbbbbb'].map((id) => ({ sourceId: id, url: `https://youtu.be/${id}`, title: id, durationSec: 60 })) });
  const media = new PlaySharedMedia({
    jobs: new ShareJobs(), sources: [source], logger: { ...quiet, info }, schedule: () => {},
    presentation: () => null,
    screens: { load: (_target, query, { share }) => screen.load('/tv', { ...query, ...shareQuery(share) }), stop: async () => {}, current: () => null },
  });
  const app = express();
  app.use('/share', createShareRouter({
    sharedExtras, endpoints: { byTarget: new Map(), default: null }, policy: sharePolicy({ targets: { 'den-tv': { label: 'Den' } } }),
    router: new ShareRouter({ handlers: [media], logger: quiet }), logger: quiet,
  }));
  const res = await request(app).post('/share/link').send({ target: 'den-tv', ...body });
  expect(res.status).toBe(200);
  await waitFor(() => expect(sent).toBeTruthy());
  return { params: sent.params, accepted: info.mock.calls.find(([event]) => event === 'share.video.accepted')?.[1] };
}

/** The player's decision once its media element knows its length. */
async function decided(container) {
  const el = await waitFor(() => {
    const found = container.querySelector('dash-video, video');
    expect(found).toBeTruthy();
    return found.shadowRoot?.querySelector('video') ?? found;
  });
  Object.defineProperty(el, 'duration', { value: 635, configurable: true });
  act(() => { el.dispatchEvent(new Event('loadedmetadata')); });
  await waitFor(() => expect(log.events.some((e) => e.event === 'playback.start-time-decision')).toBe(true));
  return log.events.find((e) => e.event === 'playback.start-time-decision').data;
}

/** A screen with nothing open mounts the Player on the command; one that is playing takes it into its queue. */
async function openedOn(params, { playing = false } = {}) {
  if (!playing) return render(<Player queue={params} clear={() => {}} />).container;
  const { container } = render(<Player play={[{ contentId: 'plex:before', mediaType: 'video', format: 'video', mediaUrl: '/before.mp4' }]} clear={() => {}} />);
  await waitFor(() => expect(container.querySelector('dash-video, video')).toBeTruthy());
  log.events.length = 0;
  await act(async () => { getPlayerQueueOpRegistry().dispatch(params); await Promise.resolve(); });
  return container;
}

beforeEach(() => {
  __resetPlayerQueueOpRegistryForTests();
  log.events.length = 0; answer.info = QUICK_START; api.items = [];
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  window.HTMLMediaElement.prototype.pause = () => {};
  window.HTMLMediaElement.prototype.load = () => {};
});
afterEach(cleanup);

describe('where a shared video starts', () => {
  const watch = `https://www.youtube.com/watch?v=${VIDEO}`;
  it.each([
    ['the quick start, nothing open', QUICK_START, false],
    ['the file, nothing open', FILE, false],
    ['the quick start, over what is playing', QUICK_START, true],
    ['the file, over what is playing', FILE, true],
  ])('at the place the page had got to: %s', async (_name, info, playing) => {
    answer.info = info;
    const { params, accepted } = await sentFor({ url: watch, startSeconds: 95 });
    expect(accepted).toMatchObject({ startSeconds: 95 });
    expect(await decided(await openedOn(params, { playing }))).toMatchObject({ mediaKey: `youtube:${VIDEO}`, requestedStart: 95, effectiveStart: 95 });
  });

  it('at the time in the link itself', async () => {
    const { params } = await sentFor({ url: `${watch}&t=95` });
    expect(await decided(await openedOn(params))).toMatchObject({ requestedStart: 95, effectiveStart: 95 });
  });

  it('at its beginning when neither says otherwise', async () => {
    const { params, accepted } = await sentFor({ url: watch });
    expect(accepted).toMatchObject({ startSeconds: null });
    expect((await decided(await openedOn(params))).effectiveStart).toBeFalsy();
  });

  it('a playlist starts as it always has, whatever the page says', async () => {
    api.items = ['aaaaaaaaaaa', 'bbbbbbbbbbb'].map((id) => ({ id: `youtube:${id}`, contentId: `youtube:${id}`, mediaType: 'video' }));
    const { params } = await sentFor({ url: 'https://www.youtube.com/playlist?list=PLabcdefghijklmnop', startSeconds: 95 });
    expect(params).not.toHaveProperty('startSeconds');
    const start = await decided(await openedOn(params));
    expect(start.mediaKey).toBe('youtube:aaaaaaaaaaa');
    expect(start.effectiveStart).toBeFalsy();
  });
});
