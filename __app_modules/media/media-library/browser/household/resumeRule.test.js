// Where a play goes on from: the page (resumePlan) and the playback resolver (placeToResume) on the same records, one
// row a case. `before` is what each did before the short look elsewhere stopped hiding the real place (2026-12-30).
import { describe, expect, it } from 'vitest';
import { PlayResponseService } from '../../../../../__capabilities/playback/server/application/services/PlayResponseService.mjs';
import { QueueService } from '../../../../../__capabilities/playback/server/application/services/QueueService.mjs';
import { buildCarryOn, buildHouseholdRecent } from '../../server/domain/householdMediaList.mjs';
import { resumePlan } from './householdModel.js';

const min = (minutes, seconds = 0) => minutes * 60 + seconds;
const FILM = min(100); const BOOK = min(600); const PART = min(60); const SONG = min(3, 20);
const day = (n) => `2026-11-${String(n).padStart(2, '0')} 20:00:00`;
const place = (playhead, on, duration) => ({ playhead, duration, percent: Math.round((100 * playhead) / duration), lastPlayed: day(on) });

/** A record as the store keeps it. `at`: [device, playhead, day] in the order they were played; the last is the last place. */
function recordOf({ at, duration = FILM, completedAt = null, watchTime = duration / 2 }) {
  const [device, playhead, on] = at.at(-1);
  return {
    contentId: 'plex:1', namespaceId: 'plex', completedAt, watchTime, lastDevice: device, ...place(playhead, on, duration),
    spots: Object.fromEntries(at.map(([id, seconds, when]) => [id, place(seconds, when, duration)])),
  };
}
const HERE = 'browser:here'; const TV = 'fleet:den-tv'; const ATTIC = 'fleet:attic-tv';
const TOP = 0;

const CASES = [
  // name, record, media, now { play, page }, before { play, page }
  ['a look of 20 s here, 40:00 on the TV', { at: [[TV, min(40), 1], [HERE, 20, 2]] }, 'video', { play: min(40), page: min(40) }, { play: TOP, page: min(40) }],
  ['4:00 of a film here, an older 40:00 on the TV', { at: [[TV, min(40), 1], [HERE, min(4), 2]] }, 'video', { play: min(4), page: [min(4), min(40)] }, { play: min(4), page: min(40) }],
  ['4:50 of a ten-hour book, 2:00:00 on another device', { at: [[TV, min(120), 1], [HERE, min(4, 50), 2]], duration: BOOK }, 'audio', { play: min(4, 50), page: [min(4, 50), min(120)] }, { play: min(4, 50), page: min(120) }],
  ['40:00 on the TV, finished elsewhere, begun again for 20 s', { at: [[TV, min(40), 1], [ATTIC, min(99), 2], [HERE, 20, 3]], completedAt: day(2) }, 'video', { play: TOP, page: TOP }, { play: TOP, page: min(40) }],
  ['the same, finished and begun again on one device', { at: [[TV, min(40), 1], [HERE, 20, 3]], completedAt: day(2) }, 'video', { play: TOP, page: TOP }, { play: TOP, page: min(40) }],
  ['finished twice: the first time is the one that is stamped', { at: [[TV, min(40), 5], [ATTIC, min(99), 6], [HERE, 20, 7]], completedAt: day(2) }, 'video', { play: TOP, page: TOP }, { play: TOP, page: min(40) }],
  ['40:00 on the TV after it was finished', { at: [[TV, min(40), 3], [HERE, 20, 4]], completedAt: day(2) }, 'video', { play: min(40), page: min(40) }, { play: TOP, page: min(40) }],
  ['two open places', { at: [[TV, min(40), 1], [HERE, min(12), 2]] }, 'video', { play: min(12), page: [min(12), min(40)] }, { play: min(12), page: [min(12), min(40)] }],
  ['a look of 20 s here, two open places elsewhere', { at: [[TV, min(40), 1], [ATTIC, min(12), 2], [HERE, 20, 3]] }, 'video', { play: min(12), page: [min(12), min(40)] }, { play: TOP, page: [min(12), min(40)] }],
  ['one place', { at: [[HERE, min(40), 1]] }, 'video', { play: min(40), page: min(40) }, { play: min(40), page: min(40) }],
  ['a finished item', { at: [[HERE, min(99), 2]], completedAt: day(2) }, 'video', { play: TOP, page: TOP }, { play: TOP, page: TOP }],
  ['finished here, an older 40:00 on the TV', { at: [[TV, min(40), 1], [HERE, min(99), 2]], completedAt: day(2) }, 'video', { play: TOP, page: TOP }, { play: TOP, page: min(40) }],
  ['part 3 of a book', { at: [[HERE, min(7), 2]], duration: PART }, 'audio', { play: min(7), page: min(7) }, { play: min(7), page: min(7) }],
  ['1:00 into a part, 20:00 of it on another device', { at: [[TV, min(20), 1], [HERE, min(1), 2]], duration: PART }, 'audio', { play: min(1), page: [min(1), min(20)] }, { play: min(1), page: min(20) }],
  ['a song left at 0:40', { at: [[HERE, 40, 1]], duration: SONG }, 'audio', { play: 40, page: 40 }, { play: 40, page: 40 }],
  ['a song left at 0:10', { at: [[HERE, 10, 1]], duration: SONG }, 'audio', { play: TOP, page: TOP }, { play: TOP, page: 10 }],
  ['a look of 20 s and nothing else', { at: [[HERE, 20, 1]] }, 'video', { play: TOP, page: TOP }, { play: TOP, page: 20 }],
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
    expect(pageOf(buildHouseholdRecent([record])[0], media)).toEqual(now.page);
    const [carried] = buildCarryOn([record]).items;
    if (carried) expect(pageOf(carried, media)).toEqual(now.page);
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
