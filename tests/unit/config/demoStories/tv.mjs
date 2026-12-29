import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { parse, stringify } from 'yaml';
import { snapshotTree } from '../../../_lib/demoHousehold.mjs';
import { ZONE, at, browserApi, copyOf, hasFfmpeg, openContent, openHousehold, quiet, runGenerator } from '../../../_lib/demoStories.mjs';
import { HouseholdMediaMemoryService } from '../../../../__app_modules/media/media-library/server/application/HouseholdMediaMemoryService.mjs';
import { YamlHouseholdMediaListsDatastore } from '../../../../__app_modules/media/media-library/server/adapters/persistence/YamlHouseholdMediaListsDatastore.mjs';

const FOLDER = 'video/slow-seasons';
const [FIRST, HALF_SEEN, NEXT] = ['01 Spring', '02 Summer', '03 Autumn'].map((name) => `files:${FOLDER}/${name}.mp4`);

/** The living room TV and the media app's front page, over local files alone. */
function openTv(house) {
  const { routers, registry, mediaProgressMemory, services } = openContent(house);
  const app = express().use(express.json());
  for (const name of ['play', 'queue', 'list', 'proxy']) app.use(`/api/v1/${name}`, routers[name]);
  const call = browserApi(app);
  const frontPage = new HouseholdMediaMemoryService({
    progressMemory: mediaProgressMemory, logger: quiet,
    playLedger: { recent: async () => [], history: async () => [] },
    listsStore: new YamlHouseholdMediaListsDatastore({ configService: house.configService }),
    contentCatalog: {
      resolveSource: (id) => registry.resolve(id),
      getItem: async (id) => { const found = registry.resolve(id); return found.adapter.getItem(found.localId); },
      getList: async (id) => registry.resolve(id).adapter.getList(id),
    },
    markContentWatched: services.markContentWatched, householdMember: () => null,
    nowTimestamp: () => '2026-12-22 19:30:00', clock: { now: () => Date.now() }, timezone: () => ZONE, progressTimeZone: ZONE,
  });
  return {
    app, call,
    place: (id) => mediaProgressMemory.findProgress(id, 'files'),
    offered: async () => (await call('api/v1/queue/program/slow-seasons')).items,
    carryOn: async () => (await frontPage.carryOn({})).items.map((item) => item.contentId ?? item.id),
    /** What the player reports as it goes, and at the end. */
    report: (id, seconds, more = {}) => call('api/v1/play/log', {
      method: 'POST', body: { type: 'files', assetId: id, title: 'Slow Seasons', seconds, percent: (seconds / 330) * 100, ...more },
    }),
  };
}

export function tvStory(story) {
  beforeEach(() => { vi.useFakeTimers({ now: at('17:10'), toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const withFfmpeg = it.skipIf(!hasFfmpeg);

  withFfmpeg('picks a paused episode up where it stopped, and offers the next one once it is finished', async () => {
    const house = await copyOf(story.home);
    const tv = openTv(house);
    const people = () => snapshotTree(path.join(house.dataDir, 'users'));
    const before = { people: people(), film: await tv.place('files:video/slow-films/Evening Tide.mp4'), first: await tv.place(FIRST) };
    const paused = (await tv.place(HALF_SEEN)).playhead;
    expect(paused).toBeGreaterThan(90);
    expect(paused).toBeLessThan(260);
    expect((await tv.place(FIRST)).percent).toBe(100);
    expect(await tv.place(NEXT)).toBeNull();

    // The living room menu opens it, and it starts at the paused place.
    const menu = await tv.call('api/v1/list/menu/tv');
    expect(menu.items.find((entry) => entry.label === 'Slow Seasons').queue).toMatchObject({ contentId: 'program:slow-seasons' });
    expect(await tv.offered()).toMatchObject([{ id: HALF_SEEN, resumePosition: paused }]);
    expect(await tv.carryOn()).toContain(HALF_SEEN);
    const playing = await tv.call(`api/v1/play/${HALF_SEEN.replace(':', '/')}`);
    expect(playing).toMatchObject({ resume_position: paused, mediaType: 'video' });
    const picture = await request(tv.app).get(playing.mediaUrl).set('range', 'bytes=0-99');
    expect(picture.status).toBe(206);

    // Stopping again part of the way keeps the new place.
    await tv.report(HALF_SEEN, paused + 20);
    expect(await tv.offered()).toMatchObject([{ id: HALF_SEEN, resumePosition: paused + 20 }]);

    // Finished, and the same finish sent twice.
    await tv.report(HALF_SEEN, 330, { status: 'completed', naturalEnd: true });
    const finished = await tv.place(HALF_SEEN);
    await tv.report(HALF_SEEN, 330, { status: 'completed', naturalEnd: true });
    expect(await tv.place(HALF_SEEN)).toEqual(finished);
    expect(finished).toMatchObject({ playhead: 330, completedAt: expect.stringContaining('2026-12-22') });

    // The next one, from its beginning, also after a restart and a refresh of the demo.
    const offersNext = async (screen) => {
      const [item, ...rest] = await screen.offered();
      expect(rest).toEqual([]);
      expect(item.id).toBe(NEXT);
      expect(item.resumePosition ?? 0).toBe(0);
      expect(await screen.carryOn()).not.toContain(HALF_SEEN);
    };
    await offersNext(tv);
    expect({ people: people(), film: await tv.place('files:video/slow-films/Evening Tide.mp4'), first: await tv.place(FIRST) }).toEqual(before);
    runGenerator(house, at('21:00'), ['--areas', 'media']);
    const later = openTv(await openHousehold(house));
    await offersNext(later);
    expect(await later.place(HALF_SEEN)).toEqual(finished);
  }, 120_000);

  withFfmpeg('does not play an episode that was taken away, or a show that was switched off', async () => {
    const house = await copyOf(story.home);
    const tv = openTv(house);
    const { mediaUrl } = await tv.call(`api/v1/play/${NEXT.replace(':', '/')}`);
    fs.renameSync(path.join(house.mediaDir, FOLDER, '03 Autumn.mp4'), path.join(house.mediaDir, 'gone.mp4'));
    await expect(tv.call(`api/v1/play/${NEXT.replace(':', '/')}`)).rejects.toMatchObject({ status: 404 });
    expect((await request(tv.app).get(mediaUrl)).status).toBe(404);
    await tv.report(HALF_SEEN, 330, { status: 'completed', naturalEnd: true });
    expect((await tv.offered()).map((item) => item.id)).not.toContain(NEXT);

    const file = path.join(house.dataDir, 'content/lists/programs/slow-seasons.yml');
    const program = parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, stringify({ ...program, items: program.items.map((entry) => ({ ...entry, active: false })) }));
    const off = openTv(await openHousehold(house));
    expect(await off.offered()).toEqual([]);
    await expect(off.call('api/v1/play/program/slow-seasons')).rejects.toMatchObject({ status: 404 });
  });
}
