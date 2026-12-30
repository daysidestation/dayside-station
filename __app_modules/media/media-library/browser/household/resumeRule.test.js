// Where a play goes on from: the page (resumePlan) and the playback resolver (placeToResume) on the same records, one
// row a case. `before` is what each did before the short look elsewhere stopped hiding the real place (2026-12-30).
import { describe, expect, it } from 'vitest';
import { PlayResponseService } from '../../../../../__capabilities/playback/server/application/services/PlayResponseService.mjs';
import { QueueService } from '../../../../../__capabilities/playback/server/application/services/QueueService.mjs';
import { buildCarryOn, buildHouseholdRecent } from '../../server/domain/householdMediaList.mjs';
import { continueCandidates, judgeContinueGroup } from '../../server/domain/continueListening.mjs';
import { resolveHouseholdEntry, resumePlan } from './householdModel.js';

const min = (minutes, seconds = 0) => minutes * 60 + seconds;
const FILM = min(100); const BOOK = min(600); const PART = min(60); const SONG = min(3, 20);
const day = (n) => `2026-11-${String(n).padStart(2, '0')} 20:00:00`;
const place = (playhead, on, duration) => ({ playhead, duration, percent: Math.round((100 * playhead) / duration), lastPlayed: day(on) });

/** A record as the store keeps it. `at`: [device, playhead, day] in the order they were played; the last is the last place. */
function recordOf({ at, duration = FILM, completedAt = null, lastCompletedAt, watchTime = duration / 2 }) {
  const [device, playhead, on] = at.at(-1);
  return {
    contentId: 'plex:1', namespaceId: 'plex', completedAt, lastCompletedAt, watchTime, lastDevice: device, ...place(playhead, on, duration),
    spots: Object.fromEntries(at.map(([id, seconds, when]) => [id, place(seconds, when, duration)])),
  };
}
const HERE = 'browser:here'; const TV = 'fleet:den-tv'; const ATTIC = 'fleet:attic-tv';
const TOP = 0;

const CASES = [
  // name, record, media, now { play, page, tile }, before { play, page }. `tile`: what Carry on's tile names and plays,
  // when that is not the page's answer; null = not in Carry on.
  ['a look of 20 s here, 40:00 on the TV', { at: [[TV, min(40), 1], [HERE, 20, 2]] }, 'video', { play: min(40), page: min(40) }, { play: TOP, page: min(40) }],
  ['4:00 of a film here, an older 40:00 on the TV', { at: [[TV, min(40), 1], [HERE, min(4), 2]] }, 'video', { play: min(4), page: [min(4), min(40)] }, { play: min(4), page: min(40) }],
  ['4:50 of a ten-hour book, 2:00:00 on another device', { at: [[TV, min(120), 1], [HERE, min(4, 50), 2]], duration: BOOK }, 'audio', { play: min(4, 50), page: [min(4, 50), min(120)] }, { play: min(4, 50), page: min(120) }],
  ['40:00 on the TV, finished elsewhere, begun again for 20 s', { at: [[TV, min(40), 1], [ATTIC, min(99), 2], [HERE, 20, 3]], completedAt: day(2) }, 'video', { play: TOP, page: TOP, tile: min(40) }, { play: TOP, page: min(40) }],
  ['the same, finished and begun again on one device', { at: [[TV, min(40), 1], [HERE, 20, 3]], completedAt: day(2) }, 'video', { play: TOP, page: TOP, tile: min(40) }, { play: TOP, page: min(40) }],
  ['40:00 here, finished here, begun again here', { at: [[HERE, min(40), 1], [HERE, 20, 3]], completedAt: day(2) }, 'video', { play: TOP, page: TOP, tile: null }, { play: TOP, page: 20 }],
  ['finished elsewhere, begun again at 4:00', { at: [[TV, min(40), 1], [HERE, min(4), 3]], completedAt: day(2) }, 'video', { play: min(4), page: min(4) }, { play: min(4), page: min(40) }],
  ['two places from before a finish', { at: [[TV, min(40), 1], [ATTIC, min(12), 2], [HERE, min(99), 3]], completedAt: day(3) }, 'video', { play: TOP, page: TOP, tile: [min(12), min(40)] }, { play: TOP, page: [min(12), min(40)] }],
  ['finished twice: the first time is the one that is stamped', { at: [[TV, min(40), 5], [ATTIC, min(99), 6], [HERE, 20, 7]], completedAt: day(2) }, 'video', { play: TOP, page: TOP, tile: min(40) }, { play: TOP, page: min(40) }],
  ['finished twice, the second time where it was begun again', { at: [[TV, min(40), 5], [HERE, 20, 7]], completedAt: day(2), lastCompletedAt: day(6) }, 'video', { play: TOP, page: TOP, tile: min(40) }, { play: TOP, page: min(40) }],
  ['40:00 on the TV after it was finished', { at: [[TV, min(40), 3], [HERE, 20, 4]], completedAt: day(2) }, 'video', { play: min(40), page: min(40) }, { play: TOP, page: min(40) }],
  ['two open places', { at: [[TV, min(40), 1], [HERE, min(12), 2]] }, 'video', { play: min(12), page: [min(12), min(40)] }, { play: min(12), page: [min(12), min(40)] }],
  ['a look of 20 s here, two open places elsewhere', { at: [[TV, min(40), 1], [ATTIC, min(12), 2], [HERE, 20, 3]] }, 'video', { play: min(12), page: [min(12), min(40)] }, { play: TOP, page: [min(12), min(40)] }],
  ['one place', { at: [[HERE, min(40), 1]] }, 'video', { play: min(40), page: min(40) }, { play: min(40), page: min(40) }],
  ['a finished item', { at: [[HERE, min(99), 2]], completedAt: day(2) }, 'video', { play: TOP, page: TOP, tile: null }, { play: TOP, page: TOP }],
  ['finished here, an older 40:00 on the TV', { at: [[TV, min(40), 1], [HERE, min(99), 2]], completedAt: day(2) }, 'video', { play: TOP, page: TOP, tile: min(40) }, { play: TOP, page: min(40) }],
  ['part 3 of a book', { at: [[HERE, min(7), 2]], duration: PART }, 'audio', { play: min(7), page: min(7) }, { play: min(7), page: min(7) }],
  ['1:00 into a part, 20:00 of it on another device', { at: [[TV, min(20), 1], [HERE, min(1), 2]], duration: PART }, 'audio', { play: min(1), page: [min(1), min(20)] }, { play: min(1), page: min(20) }],
  ['a song left at 0:40', { at: [[HERE, 40, 1]], duration: SONG }, 'audio', { play: 40, page: 40 }, { play: 40, page: 40 }],
  ['a song left at 0:10', { at: [[HERE, 10, 1]], duration: SONG }, 'audio', { play: TOP, page: TOP }, { play: TOP, page: 10 }],
  ['1:40 of a 25-minute episode', { at: [[HERE, min(1, 40), 1]], duration: min(25) }, 'video', { play: TOP, page: TOP, tile: null }, { play: TOP }],
  ['20:00 of a ten-hour video, 60 s of it watched', { at: [[HERE, min(20), 1]], duration: BOOK, watchTime: 60 }, 'video', { play: TOP, page: TOP, tile: null }, { play: TOP }],
  ['1:40 here, 12:00 on the TV from before it was finished', { at: [[TV, min(12), 1], [HERE, min(1, 40), 3]], duration: min(25), completedAt: day(2) }, 'video', { play: TOP, page: TOP, tile: min(12) }, { play: TOP }],
  ['a look of 20 s and nothing else', { at: [[HERE, 20, 1]] }, 'video', { play: TOP, page: TOP, tile: null }, { play: TOP, page: 20 }],
];

const player = new PlayResponseService({ mediaProgressMemory: null });
const item = (media, duration) => ({ id: 'plex:1', source: 'plex', resumable: true, mediaUrl: '/x', mediaType: media, duration });
const pageOf = (entry, media) => {
  const plan = resumePlan(entry, { mediaType: media });
  if (plan.kind === 'start') return TOP;
  return plan.kind === 'choose' ? plan.spots.map(({ playhead }) => playhead) : plan.spot.playhead;
};

describe.each(CASES)('%s', (_name, made, media, now, before) => {
  const record = recordOf(made);
  it('a play goes on from the right place', () => {
    expect(player.startPositionFor(item(media, record.duration), record)).toBe(now.play);
    // The resolver read only the last place, before.
    expect(player.startPositionFor(item(media, record.duration), { ...record, spots: {} })).toBe(before.play);
    expect(player.toPlayResponse(item(media, record.duration), record, { resume: false }).resume_position).toBeUndefined();
  });
  it('the page offers it too, from either list', () => {
    const found = (items) => resolveHouseholdEntry('plex:1', { data: { items } }).entry;
    expect(pageOf(found(buildHouseholdRecent([record])), media)).toEqual(now.page);
    const carried = media === 'video' && found(buildCarryOn([record]).items);
    if (carried) expect(pageOf(carried, media)).toEqual(now.page);
  });
  // Carry on's books are Continue listening's rows (below); it lists no songs.
  it.runIf(media === 'video')('the tile in Carry on plays the place it names', () => {
    const tile = now.tile === undefined ? now.page : now.tile;
    const [carried] = buildCarryOn([record]).items;
    if (tile === null) { expect(carried).toBeUndefined(); return; }
    expect(pageOf(carried, media)).toEqual(tile);
    expect(carried.playhead).toBe([tile].flat()[0]);
    expect(carried.finished).toBe(false);
    const from = made.at.find(([, playhead]) => playhead === carried.playhead)[0];
    expect(carried.playedOn.deviceId).toBe(from);
  });
  it('page and resolver agree: the first place offered is the one a play takes', () => {
    expect([now.page].flat()[0]).toBe(now.play);
  });
  it('a queue goes on from it too', async () => {
    const queue = new QueueService({ mediaProgressMemory: { listSourceProgress: async () => [record] }, timeZone: 'UTC' });
    const [first] = await queue.resolveQueue([item(media, record.duration)], 'plex', { ordered: true });
    // A queue lets a listener's first three minutes go, as it did before.
    const floor = Math.min(180, record.duration / 10);
    expect(first.resumePosition ?? 0).toBe(now.play >= floor ? now.play : 0);
  });
});

// In general: a row of either list says the place its press plays, whatever the record holds.
describe('every row shows the place it plays', () => {
  const nowEpoch = Date.parse('2026-11-09T20:00:00');
  const rowsOf = (record) => {
    const [current] = continueCandidates([record], { nowEpoch });
    const judged = (groupId, parts) => current && judgeContinueGroup({ groupId, current, groupRecords: [record], parts, display: { type: 'track' }, minListenedSec: 300 }).row;
    const parts = ['plex:0', 'plex:1', 'plex:2'].map((id) => ({ id, duration: record.duration }));
    // As the household service hands them to the page.
    const listening = [judged('plex:1'), judged('plex:book', parts)].filter(Boolean).map((row) => ({ ...row, playedOn: null, spots: [] }));
    return [...buildCarryOn([record]).items.map((row) => [row, 'video']), ...listening.map((row) => [row, 'audio'])];
  };
  // What the server plays of the same record. A row with `lastPlace` stands at another device's place, which only its
  // own press asks for: that one is held against what the page sends.
  const playedFrom = (row, media, record) => (row.lastPlace
    ? pageOf(row, media)
    : player.startPositionFor(item(media, record.duration), record));
  it.each(CASES)('%s', (_name, made) => {
    const record = { ...recordOf(made), listenedSec: min(30) };
    for (const [row, media] of rowsOf(record)) expect([media, row.playhead]).toEqual([media, [playedFrom(row, media, record)].flat()[0]]);
  });
  // A game goes on from its own save, so an old record with a place in one is no row.
  it.each(CASES)('%s: a game has none', (_name, made) => {
    const record = { ...recordOf(made), contentId: 'retroarch:gb/sample-game', namespaceId: 'retroarch' };
    expect(buildCarryOn([record]).items).toEqual([]);
    expect(resumePlan(resolveHouseholdEntry(record.contentId, { data: { items: buildHouseholdRecent([record]) } }).entry)).toEqual({ kind: 'start' });
  });
  it('and there are rows to judge', () => {
    const rows = CASES.flatMap(([, made]) => rowsOf({ ...recordOf(made), listenedSec: min(30) }));
    expect(rows.filter(([row, media]) => media === 'video' && !row.lastPlace).length).toBeGreaterThan(5);
    expect(rows.filter(([row]) => row.lastPlace).length).toBeGreaterThan(3);
    expect(rows.filter(([, media]) => media === 'audio').length).toBeGreaterThan(8);
  });
});

// Continue listening (the phone's list, and the books in Carry on) says the place a play takes.
describe('Continue listening', () => {
  const PLACES = [
    ['20 s here, 2:00:00 on the TV', { at: [[TV, min(120), 1], [HERE, 20, 2]], duration: BOOK }, min(120), TV],
    ['4:50 here, an older 2:00:00 on the TV', { at: [[TV, min(120), 1], [HERE, min(4, 50), 2]], duration: BOOK }, min(4, 50), HERE],
    ['1:00 here, 20:00 on the TV', { at: [[TV, min(20), 1], [HERE, min(1), 2]], duration: BOOK }, min(1), HERE],
  ];
  it.each(PLACES)('%s', (_name, made, playhead, device) => {
    const record = { ...recordOf(made), listenedSec: min(30) };
    const [current] = continueCandidates([record], { nowEpoch: Date.parse('2026-11-05T20:00:00') });
    expect(current.lastDevice).toBe(device);
    const { row } = judgeContinueGroup({ groupId: 'plex:1', current, groupRecords: [record], display: { type: 'track' }, minListenedSec: 300 });
    expect(row).toMatchObject({ playhead, remainingSec: BOOK - playhead, lastPlayed: record.lastPlayed });
  });
});
