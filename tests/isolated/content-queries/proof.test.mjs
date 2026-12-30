/**
 * The proof of the query model: every shape a saved query can have, played through it, is
 * today's queue, and each display today's shelf: as recorded before the two readers shared any
 * code with the model (todaysAnswers.json), and as they answer now. Clock and chance are fixed;
 * all of the household is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryReaders } from '../../../__capabilities/content-catalog/server/composition/installation.mjs';
import { arrangePage } from '../../../__app_modules/media/media-library/server/domain/displays.mjs';
import { seededRandom } from '#shared/random/seededRandom.mjs';
import { compareDisplay, compareQueue, displayByModel, displayToday, isShelfQuery, queueOf } from '../../../__app_modules/media/media-library/cli/queryComparison.mjs';
import { DISPLAYS, QUERY_NAMES, readFile, sampleHousehold } from './sampleHousehold.mjs';
import { BY_CHANCE, DAYS, SEEDS, momentOf, recordQueue, recordShelf } from './record.mjs';
import todays from './todaysAnswers.json' with { type: 'json' };

const logger = { debug() {}, info() {}, warn() {}, error() {} };

/** Today's readers and the model, each drawing the same chance from its beginning. */
function both(date, chance) {
  const { now } = momentOf(date);
  const make = () => createQueryReaders({ ...sampleHousehold(), random: chance(), now: () => now, logger });
  return { ...make(), answers: make().answers };
}
const fixed = () => () => 0.37;

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

/** What the model answers, as it is recorded. */
async function queueByModel(name, { answers }, moment) {
  const { items, audio, ordered } = queueOf(await answers.answer(name, moment));
  return recordQueue({ items: items.map(({ item }) => item), audio, ordered });
}

describe.each(Object.entries(DAYS))('on a day %s', (_day, date) => {
  const moment = momentOf(date);

  it.each(QUERY_NAMES)('the queue of "%s"', async (name) => {
    const readers = both(date, fixed);
    expect(await queueByModel(name, readers, moment)).toEqual(todays.queues[date][name]);
    const { differences } = await compareQueue({ name, ...both(date, fixed), moment });
    // A kind nobody knows gives nothing, as today, and the model says so.
    expect(differences).toEqual(name === 'odd' ? [{ what: 'failed', failed: [{ type: 'no-such-kind', id: null, source: null, reason: 'unsupported' }] }] : []);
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
    expect(await queueByModel(name, both(DAYS.Wednesday, chance), momentOf(DAYS.Wednesday))).toEqual(todays.byChance[name][seed]);
    expect((await compareQueue({ name, ...both(DAYS.Wednesday, chance), moment: momentOf(DAYS.Wednesday) })).differences).toEqual([]);
  }
});

describe('the invented files are no empty proof', () => {
  const NOTHING = ['empty-photos', 'odd', 'reviewed-with-music'];

  it.each(QUERY_NAMES)('"%s" holds what it is there for', async (name) => {
    const { answers } = both(DAYS.Wednesday, fixed);
    const result = await answers.answer(name, momentOf(DAYS.Wednesday));
    if (NOTHING.includes(name) || name === 'nothing-in-it') expect(result.nodes).toEqual([]);
    else expect(result.nodes.length).toBeGreaterThan(0);
    if (isShelfQuery({ items: readFile(name).items ?? [readFile(name)] })) expect(queueOf(result).items).toEqual([]);
  });

  it('cards keep the ids their watch history goes by, also from a query in a query', async () => {
    const { answers } = both(DAYS.Wednesday, fixed);
    const { items } = queueOf(await answers.answer('nested', momentOf(DAYS.Wednesday)));
    expect(items.map(({ id }) => id).filter((id) => id.startsWith('titlecard:'))).toEqual(['titlecard:nested:0', 'titlecard:show:0', 'titlecard:show:3', 'titlecard:show:5']);
  });

  it('parts, pieces and clips are among them', async () => {
    const { answers } = both(DAYS.Wednesday, fixed);
    const ids = async (name) => queueOf(await answers.answer(name, momentOf(DAYS.Wednesday))).items.map(({ id }) => id);
    expect(await ids('films')).toEqual(expect.arrayContaining(['immich:v1#clip', 'immich:v2#seg0', 'immich:v2#seg2', 'immich:v3', 'immich:p7']));
    expect((await ids('songs')).sort()).toEqual(['plex:21#1', 'plex:21#2', 'plex:21#4', 'plex:22#1', 'plex:22#2', 'plex:22#4']);
    expect((await ids('reviewed')).sort()).toEqual(['plex:11', 'plex:12', 'plex:21#1', 'plex:22#4']);
    expect(await ids('week')).toEqual(['plex:1', 'plex:31', 'plex:32', 'plex:31', 'plex:32']);
    expect(await ids('news')).toEqual(['files:video/sample/one/20261230.mp4']);
  });
});
