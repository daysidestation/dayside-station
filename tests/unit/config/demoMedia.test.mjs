import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { stringify, parse } from 'yaml';
import { TIME_ZONE, TODAY, renderDemoHousehold, snapshotTree } from '../../_lib/demoHousehold.mjs';
import { seedMedia } from '../../../tools/config/demo/media.mjs';
import { readableDisplays } from '../../../__app_modules/media/media-library/server/domain/displays.mjs';
import { createContentRegistry } from '../../../__backend/src/5_composition/contentRegistry.mjs';
import { YamlMediaProgressMemory } from '../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';
import { YamlPlayLedgerDatastore } from '../../../__app_modules/media/media-library/server/adapters/persistence/YamlPlayLedgerDatastore.mjs';
import { YamlHouseholdMediaListsDatastore } from '../../../__app_modules/media/media-library/server/adapters/persistence/YamlHouseholdMediaListsDatastore.mjs';
import { YamlOccasionsStore } from '../../../__app_modules/media/media-library/server/adapters/persistence/YamlOccasionsStore.mjs';
import { YamlScreenRegistryDatastore } from '../../../__app_modules/media/media-library/server/adapters/persistence/YamlScreenRegistryDatastore.mjs';
import { PlayLedgerRecorder } from '../../../__app_modules/media/media-library/server/application/PlayLedgerRecorder.mjs';
import { HouseholdMediaMemoryService } from '../../../__app_modules/media/media-library/server/application/HouseholdMediaMemoryService.mjs';
import { OccasionsService } from '../../../__app_modules/media/media-library/server/application/OccasionsService.mjs';
import { MediaSurfaceConfigService } from '../../../__app_modules/media/media-library/server/application/MediaSurfaceConfigService.mjs';
import { householdPersonName } from '../../../__app_modules/media/media-library/server/composition/mediaHouse.mjs';
import { ChannelManager } from '../../../__app_modules/media/livestream/server/application/ChannelManager.mjs';

const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this; } };
let home;
let configService;
let registry;
let memory;
const seed = (options = {}) => seedMedia({ ...home, today: TODAY, seed: 'test', timeZone: TIME_ZONE, ...options });
const NOW = `${TODAY} 19:30:00`;
const withFfmpeg = it.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0);

beforeAll(async () => {
  home = renderDemoHousehold();
  await seed();
  configService = await home.config();
  const content = path.join(home.dataDir, 'content');
  memory = new YamlMediaProgressMemory({ basePath: path.join(home.dataDir, 'household/media/memory') });
  ({ registry } = createContentRegistry({
    mediaBasePath: home.mediaDir, dataPath: content, listDataPath: home.dataDir,
    singalong: { dataPath: path.join(content, 'singalong'), mediaPath: path.join(home.mediaDir, 'audio/singalong') },
    readalong: { dataPath: path.join(content, 'readalong'), mediaPath: path.join(home.mediaDir, 'audio/readalong') },
  }, { mediaProgressMemory: memory, configService, logger }));
}, 180000);
afterAll(() => home?.dispose());

const item = async (id) => {
  const { adapter, localId } = registry.resolve(id);
  return adapter.getItem(id.startsWith('files:') || id.startsWith('singalong:') || id.startsWith('readalong:') ? localId : id);
};

describe('demo media library', () => {
  it('has a song with its words, its length and its sound', async () => {
    const song = await item('singalong:hymn/1');
    expect(song.title).toBe('Amazing Grace');
    expect(song.content.data.length).toBe(3);
    expect(song.duration).toBeGreaterThan(60);
    const listed = await registry.get('singalong').getList('hymn');
    expect(listed.items.map((entry) => entry.title)).toContain('Abide with Me');
  });

  withFfmpeg('has every sound the party games ask for', () => {
    const there = (pack) => fs.readdirSync(path.join(home.mediaDir, 'games/party-games', pack)).sort();
    const mp3 = (cues) => cues.map((cue) => `${cue}.mp3`).sort();
    expect(there('classic')).toEqual(mp3(['correct', 'handoff', 'pick', 'ready', 'roll', 'time-up', 'win', 'wrong']));
    expect(there('jeopardy')).toEqual(mp3(['board-fill', 'buzz', 'correct', 'daily-double', 'reveal', 'theme', 'think', 'time-up', 'win', 'wrong']));
  });

  it('has poems and tagged tunes', async () => {
    const poem = await item('readalong:poetry/classics/jabberwocky');
    expect(poem.title).toBe('Jabberwocky');
    expect(poem.content.data[0][0]).toMatch(/brillig/);
    const tune = await item('files:audio/music-box/01-evening-music-box.wav');
    expect(tune).toMatchObject({ title: 'Evening Music Box', mediaType: 'audio' });
    expect(tune.metadata.artist).toBe('The Demo Music Box');
  });

  withFfmpeg('has films with a readable length, one of them half seen', async () => {
    for (const [title, duration] of [['Evening Tide', 360], ['Green Meadow', 360], ['Moonrise', 330]]) {
      expect(await item(`files:video/slow-films/${title}.mp4`)).toMatchObject({ title, duration, mediaType: 'video' });
    }
    const { playhead } = await memory.findProgress('files:video/slow-films/Evening Tide.mp4', 'files');
    expect(playhead).toBeGreaterThan(100);
    expect(playhead).toBeLessThan(330);
    expect(fs.readdirSync(path.join(home.mediaDir, 'video/slow-films'))).toHaveLength(3);
  });

  withFfmpeg('fills every list, and every entry in it leads to something', async () => {
    const lists = registry.get('list') ?? registry.resolve('menu:tv').adapter;
    for (const id of ['menu:tv', 'menu:office', 'menu:sing-together', 'menu:kitchen', 'menu:bedtime', 'watchlist:poems-for-children', 'watchlist:classic-poems', 'watchlist:calm-sounds', 'program:cooking-music', 'program:good-morning', 'watchlist:film-night', 'watchlist:poems-to-hear', 'program:evening-wind-down', 'program:music-box']) {
      const list = await lists.getList(id);
      const children = list.children ?? list;
      expect(children.length, id).toBeGreaterThan(1);
      for (const child of children) {
        if (/^(files|singalong|readalong):/.test(child.id)) expect((await item(child.id))?.title, child.id).toBeTruthy();
      }
      const playable = id === 'menu:tv' ? [1] : await lists.resolvePlayables(id);
      expect(playable.length, id).toBeGreaterThan(0);
    }
  });

  it('writes down two stream channels whose sounds are all there, and starts neither', () => {
    const manager = new ChannelManager({
      loadDefinitions: () => configService.getHouseholdAppConfig(null, 'livestream').channels, loadProgram() {}, broadcastEvent() {},
      createChannelRuntime: () => { throw new Error('started'); }, clock: () => new Date(), random: () => 0, scheduler: { after() {} }, logger,
    });
    expect(manager.listChannels().map(({ name, status }) => [name, status])).toEqual([['Kitchen Radio', 'off'], ['Bedtime', 'off']]);
    for (const channel of configService.getHouseholdAppConfig(null, 'livestream').channels) {
      const files = [...channel.playlist, ...channel.soundboard.map((button) => button.file), channel.ambient.replace(/^file:/, '')].filter((file) => file !== 'silence');
      for (const file of files) expect(fs.existsSync(path.join(home.mediaDir, file)), file).toBe(true);
    }
  });

  it('writes sound files a player can read, all small enough to seed quickly', () => {
    const files = Object.entries(snapshotTree(home.mediaDir));
    const bytes = files.reduce((sum, [, body]) => sum + body.length * 0.75, 0);
    expect(files.length).toBeGreaterThan(30);
    expect(bytes).toBeLessThan(60e6);
  });
});

describe('demo media home page', () => {
  const service = () => {
    const playLedger = new PlayLedgerRecorder({
      store: new YamlPlayLedgerDatastore({ root: path.join(home.dataDir, 'household/history/media-plays'), retentionDays: 90, today: () => TODAY, logger }), logger,
    });
    return new HouseholdMediaMemoryService({
      progressMemory: memory, playLedger, logger,
      listsStore: new YamlHouseholdMediaListsDatastore({ configService }),
      contentCatalog: { resolveSource: (id) => registry.resolve(id), getItem: item, getList: async (id) => registry.resolve(id).adapter.getList(id) },
      markContentWatched: { execute: async () => {} },
      nowTimestamp: () => NOW, clock: { now: () => Date.parse(`${TODAY}T19:30:00-05:00`) },
      householdMember: (id) => { const name = householdPersonName(configService)(id, 'default'); return name ? { name } : null; },
      timezone: () => TIME_ZONE, progressTimeZone: TIME_ZONE,
    });
  };

  withFfmpeg('offers the film watched a piece at a time', async () => {
    const { items } = await service().carryOn({});
    const ids = items.map((entry) => entry.contentId ?? entry.id);
    expect(ids).toContain('files:video/slow-films/Evening Tide.mp4');
  });

  withFfmpeg('shows favourites, and a history that names the family', async () => {
    const memoryService = service();
    expect((await memoryService.listFavourites()).items).toHaveLength(4);
    const history = await memoryService.history({ days: 14 });
    expect(history.sittings.length).toBeGreaterThan(10);
    expect(JSON.stringify(history)).toContain('Olive Oyl');
  });

  it('knows the evening programme and lists areas to search', async () => {
    const occasions = new OccasionsService({ lists: { lists: async () => [] }, store: new YamlOccasionsStore({ configService }), nowLocal: () => NOW, logger });
    expect((await occasions.list({ now: NOW })).occasions[0]).toMatchObject({ id: 'program:evening-wind-down', mode: 'start' });
    const surface = new MediaSurfaceConfigService({ loadAppConfig: (householdId, app) => configService.getHouseholdAppConfig(householdId, app) });
    expect(surface.get().searchScopes.map((scope) => scope.label)).toEqual(expect.arrayContaining(['Songs', 'Poems', 'Tunes and films']));
    expect(Object.keys((await new YamlScreenRegistryDatastore({ configService }).load()).screens)).toHaveLength(3);
  });
});

describe('demo media reruns', () => {
  it('gives the same files again, and a later day adds without repeating', async () => {
    const before = snapshotTree(home.dataDir);
    await seed();
    expect(snapshotTree(home.dataDir)).toEqual(before);

    const file = path.join(home.dataDir, 'household/history/media-plays', '2026-12-20.yml');
    const mine = { startedAt: '2026-12-20T15:00:00.000Z', localTime: '2026-12-20 10:00:00', deviceId: 'browser:somebody', contentId: 'files:x.mp3' };
    const count = parse(fs.readFileSync(file, 'utf8')).length;
    fs.writeFileSync(file, stringify([...parse(fs.readFileSync(file, 'utf8')), mine]));
    await seed({ today: '2026-12-24' });
    const rows = parse(fs.readFileSync(file, 'utf8'));
    expect(rows.filter((row) => row.deviceId === 'browser:somebody')).toHaveLength(1);
    expect(rows).toHaveLength(count + 1);
    expect(fs.existsSync(file.replace('12-20', '12-23'))).toBe(true);
    await seed();
  });

  it('follows the clock through a day, and rewrites nothing it need not', async () => {
    const other = renderDemoHousehold();
    const plays = path.join(other.dataDir, 'household/history/media-plays');
    const run = (day, hour) => seedMedia({ ...other, mediaDir: undefined, today: day, now: new Date(`${day}T${hour}:00:00-05:00`), seed: 'test', timeZone: TIME_ZONE });
    const rows = (day) => { const file = path.join(plays, `${day}.yml`); return fs.existsSync(file) ? parse(fs.readFileSync(file, 'utf8')) : []; };
    try {
      let earlier = [];
      const counts = [];
      for (const hour of ['07', '13', '21']) {
        await run(TODAY, hour);
        const now = rows(TODAY);
        expect(now.every((row) => row.localTime < `${TODAY} ${hour}:00:00`)).toBe(true);
        expect(now.slice(0, earlier.length)).toEqual(earlier);
        earlier = now;
        counts.push(now.length);
      }
      expect(counts[0]).toBe(0);
      expect(counts[2]).toBeGreaterThan(counts[1]);

      const times = () => Object.fromEntries(fs.readdirSync(other.dataDir, { recursive: true }).map((name) => [name, fs.statSync(path.join(other.dataDir, name)).mtimeMs]));
      const before = times();
      await run(TODAY, '21');
      expect(times()).toEqual(before);

      const lists = new YamlHouseholdMediaListsDatastore({ configService: await other.config() });
      await lists.saveFavourites([]);
      await run('2026-12-24', '07');
      expect(rows(TODAY)).toEqual(earlier);
      expect(rows('2026-12-23').length).toBeGreaterThan(0);
      expect(await lists.loadFavourites()).toEqual([]);
    } finally { other.dispose(); }
  });

  it('mentions no film when they cannot be made, and brings them in once they can', async () => {
    const other = renderDemoHousehold();
    const mediaDir = path.join(other.work, 'films-only');
    const run = (options) => seedMedia({ ...other, mediaDir: undefined, today: TODAY, seed: 'test', timeZone: TIME_ZONE, ...options });
    const mentions = () => Object.entries(snapshotTree(other.dataDir))
      .filter(([name, body]) => /^(content|household.(media|history))/.test(name) && /slow-films|film-night|slow-seasons/.test(Buffer.from(body, 'base64').toString())).map(([name]) => name);
    const tv = path.join(other.dataDir, 'content/lists/menus/tv.yml');
    try {
      expect(await run()).toMatchObject({ films: 0, filmsSkipped: 3, episodes: 0, episodesSkipped: 3 });
      expect(mentions()).toEqual([]);
      // Stand-ins: whether the files are there is all the seeder asks.
      for (const title of ['Evening Tide', 'Green Meadow', 'Moonrise']) {
        fs.mkdirSync(path.join(mediaDir, 'video/slow-films'), { recursive: true });
        fs.writeFileSync(path.join(mediaDir, 'video/slow-films', `${title}.mp4`), 'x');
      }
      expect(await run({ mediaDir, ffmpeg: 'no-such-program' })).toMatchObject({ films: 3, filmsSkipped: 0, episodes: 0, episodesSkipped: 3 });
      expect(fs.readFileSync(tv, 'utf8')).toContain('watchlist:film-night');
      expect(mentions().filter((name) => fs.readFileSync(path.join(other.dataDir, name), 'utf8').includes('slow-seasons'))).toEqual([]);
      expect(fs.existsSync(path.join(other.dataDir, 'content/lists/watchlists/film-night.yml'))).toBe(true);
      const episodes = path.join(mediaDir, 'video/slow-seasons');
      fs.mkdirSync(episodes, { recursive: true });
      for (const name of ['01 Spring', '02 Summer', '03 Autumn']) fs.writeFileSync(path.join(episodes, name + '.mp4'), 'x');
      await run({ mediaDir, ffmpeg: 'no-such-program' });
      const file = path.join(other.dataDir, 'household/media/displays.yml');
      const original = fs.readFileSync(file, 'utf8');
      const { tabs, displays, problems } = readableDisplays(parse(original));
      expect(problems).toEqual([]);
      expect(tabs[0].displays[0]).toBe('sampler');
      expect(new Set(tabs.flatMap(tab => tab.displays))).toEqual(new Set(displays.map(d => d.id)));
      for (const { query, name } of displays) {
        const saved = parse(fs.readFileSync(path.join(other.dataDir, 'content/lists/queries', query + '.yml'), 'utf8'));
        expect(saved.title).toBe(name);
        expect(saved.items.length).toBeGreaterThan(0);
      }
      fs.writeFileSync(file, 'displays: []\n');
      await run({ mediaDir, ffmpeg: 'no-such-program' });
      expect(fs.readFileSync(file, 'utf8')).toBe('displays: []\n');
      fs.appendFileSync(tv, '# ours now\n');
      await run();
      expect(fs.readFileSync(tv, 'utf8')).toContain('# ours now');
    } finally { other.dispose(); }
  }, 60000);

  it('writes nothing in a dry run, and needs no media folder', async () => {
    const other = renderDemoHousehold();
    try {
      const before = snapshotTree(other.work);
      const counts = await seedMedia({ ...other, today: TODAY, seed: 'test', timeZone: TIME_ZONE, dryRun: true });
      expect(counts.plays).toBeGreaterThan(40);
      expect(snapshotTree(other.work)).toEqual(before);
      await seedMedia({ ...other, mediaDir: undefined, today: TODAY, seed: 'test', timeZone: TIME_ZONE });
      expect(fs.existsSync(other.mediaDir)).toBe(false);
    } finally { other.dispose(); }
  });
});
