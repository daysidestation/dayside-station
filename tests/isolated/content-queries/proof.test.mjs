/**
 * The proof of the query model: every shape a saved query can have is the queue and the menu tile
 * that it was before the player asked the model (todaysAnswers.json, todaysTiles.json), but for
 * the titles to look at, which played nothing then. Each display is today's shelf: as recorded,
 * and as its reader answers now. Clock and chance are fixed; all of the household is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryReaders } from '../../../__capabilities/content-catalog/server/composition/installation.mjs';
import { arrangePage } from '../../../__app_modules/media/media-library/server/domain/displays.mjs';
import { seededRandom } from '#shared/random/seededRandom.mjs';
import { titlesIn } from '../../../__capabilities/content-catalog/server/queries.mjs';
import { isUnopened } from '../../../__capabilities/content-catalog/server/queue-policy.mjs';
import { compareDisplay, displayByModel, displayToday, isShelfQuery, tileOf } from '../../../__app_modules/media/media-library/cli/queryComparison.mjs';
import { DISPLAYS, QUERY_NAMES, readFile, sampleHousehold } from './sampleHousehold.mjs';
import { BY_CHANCE, DAYS, SEEDS, momentOf, recordQueue, recordShelf } from './record.mjs';
import todays from './todaysAnswers.json' with { type: 'json' };
import tiles from './todaysTiles.json' with { type: 'json' };

const logger = { debug() {}, info() {}, warn() {}, error() {} };

/** The readers, the model for a shelf and the model for a player, each drawing the same chance from its beginning. */
function both(date, chance) {
  const { now } = momentOf(date);
  const make = () => createQueryReaders({ ...sampleHousehold(), random: chance(), now: () => now, logger });
  return { ...make(), answers: make().answers, play: make().play };
}
const fixed = () => () => 0.37;

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

/** A player's queue as it is recorded, without the titles that wait to be opened. */
const recorded = async (name, { play }, moment) => {
  const { items, ...played } = await play.play(name, moment);
  return recordQueue({ ...played, items: items.filter((item) => !isUnopened(item)) });
};
const shelf = (name) => isShelfQuery({ items: readFile(name).items ?? [readFile(name)] });
/** A query with titles to look at among others. */
const MIXED = ['both'];

describe.each(Object.entries(DAYS))('on a day %s', (_day, date) => {
  const moment = momentOf(date);

  it.each(QUERY_NAMES)('the queue of "%s"', async (name) => {
    const readers = both(date, fixed);
    expect(await recorded(name, readers, moment)).toEqual(todays.queues[date][name]);
    // A kind nobody knows gives nothing, and the model says so.
    const { failed, pending } = await both(date, fixed).play.play(name, moment);
    expect({ failed, pending }).toEqual({ failed: name === 'odd' ? [{ type: 'no-such-kind', id: null, source: null, reason: 'unsupported' }] : [], pending: false });
  });

  it.each(QUERY_NAMES.filter((name) => !shelf(name) && !MIXED.includes(name)))('the menu tile of "%s"', async (name) => {
    const { tile, opened } = tiles[date][name];
    // These two had one picture when their contents were read and another when not; now both times the first.
    const thumbnail = ['empty-with-music', 'reviewed-with-music'].includes(name) ? opened.thumbnail : tile.thumbnail;
    expect(await tileOf(both(date, fixed).adapter, `query:${name}`, { contents: false })).toEqual({ ...tile, thumbnail });
    expect(await tileOf(both(date, fixed).adapter, `query:${name}`)).toEqual(opened);
  });

  it.each(DISPLAYS)('the shelf "$id"', async (display) => {
    const readers = both(date, fixed);
    expect(recordShelf((await displayByModel({ display, answers: readers.answers, moment })).titles)).toEqual(todays.shelves[date][display.id] ?? []);
    expect((await compareDisplay({ display, ...readers, moment, date })).differences).toEqual([]);
  });

  it('a page of them all, each title once', async () => {
    const readers = both(date, fixed);
    const page = async (titlesOf) => arrangePage({
      displays: DISPLAYS, date, max: 3,
      titles: new Map(await Promise.all(DISPLAYS.map(async (display) => [display.id, (await titlesOf(display)).titles.map(({ id }) => ({ id }))]))),
    });
    const today = await page((display) => displayToday({ display, queryTitles: readers.queryTitles, date }));
    expect(today.shelves.length).toBeGreaterThan(2);
    expect(await page((display) => displayByModel({ display, answers: readers.answers, moment }))).toEqual(today);
  });
});

it.each(BY_CHANCE)('"%s" with any chance, not only a fixed one', async (name) => {
  for (const seed of SEEDS) {
    // `show` draws for a picture and for its photos: one number for both, another for each seed.
    const chance = name === 'show' ? () => () => seededRandom(seed)() : () => seededRandom(seed);
    expect(await recorded(name, both(DAYS.Wednesday, chance), momentOf(DAYS.Wednesday))).toEqual(todays.byChance[name][seed]);
  }
});

describe('the invented files are no empty proof', () => {
  const NOTHING = ['empty-photos', 'odd', 'reviewed-with-music'];

  it.each(QUERY_NAMES)('"%s" holds what it is there for', async (name) => {
    const { answers, play } = both(DAYS.Wednesday, fixed);
    const result = await answers.answer(name, momentOf(DAYS.Wednesday));
    if (NOTHING.includes(name) || name === 'nothing-in-it') expect(result.nodes).toEqual([]);
    else expect(result.nodes.length).toBeGreaterThan(0);
    if (!shelf(name)) return;
    const { items, inOrder } = await play.play(name, momentOf(DAYS.Wednesday));
    expect(items.every(isUnopened)).toBe(true);
    expect(items.map(({ id }) => id)).toEqual(titlesIn(result.nodes).map(({ id }) => id).filter((id) => !id.startsWith('app:')));
    expect(inOrder).toBe(items.length > 0);
  });

  it('titles to look at have a tile with the picture of the first, and stand in their places among others', async () => {
    const { adapter, answers, play } = both(DAYS.Wednesday, fixed);
    for (const name of QUERY_NAMES.filter(shelf)) {
      const [first] = titlesIn((await answers.answer(name, momentOf(DAYS.Wednesday))).nodes);
      expect((await tileOf(adapter, `query:${name}`, { contents: false })).thumbnail).toBe(first?.art.url ?? null);
    }
    const { items } = await play.play('both', momentOf(DAYS.Wednesday));
    expect(new Set(items.map(isUnopened))).toEqual(new Set([true, false]));
  });

  it('cards keep the ids their watch history goes by, also from a query in a query', async () => {
    const { items } = await both(DAYS.Wednesday, fixed).play.play('nested', momentOf(DAYS.Wednesday));
    expect(items.map(({ id }) => id).filter((id) => id.startsWith('titlecard:'))).toEqual(['titlecard:nested:0', 'titlecard:show:0', 'titlecard:show:3', 'titlecard:show:5']);
  });

  it('parts, pieces and clips are among them', async () => {
    const readers = both(DAYS.Wednesday, fixed);
    const ids = async (name) => (await readers.play.play(name, momentOf(DAYS.Wednesday))).items.map(({ id }) => id);
    expect(await ids('films')).toEqual(expect.arrayContaining(['immich:v1#clip', 'immich:v2#seg0', 'immich:v2#seg2', 'immich:v3', 'immich:p7']));
    expect((await ids('songs')).sort()).toEqual(['plex:21#1', 'plex:21#2', 'plex:21#4', 'plex:22#1', 'plex:22#2', 'plex:22#4']);
    expect((await ids('reviewed')).sort()).toEqual(['plex:11', 'plex:12', 'plex:21#1', 'plex:22#4']);
    expect(await ids('week')).toEqual(['plex:1', 'plex:31', 'plex:32', 'plex:31', 'plex:32']);
    expect(await ids('news')).toEqual(['files:video/sample/one/20261230.mp4']);
  });
});
