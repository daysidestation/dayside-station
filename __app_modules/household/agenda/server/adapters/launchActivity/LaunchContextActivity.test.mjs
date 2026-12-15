import { expect, it } from 'vitest';
import { LaunchContextActivity } from './LaunchContextActivity.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { agendaOccurrenceKey } from '../../domain/services/launchScope.mjs';
import {
  Launch, LaunchActivity, MemoryLaunchRepository, RESERVATION_TTL_MS,
} from '../../../../../../__capabilities/content-catalog/server/participant-launch.mjs';


const occurrenceId = OccurrenceId.of('series-a', '2030-01-06');
const T0 = new Date('2030-01-06T18:00:00Z');

async function setup() {
  const repository = new MemoryLaunchRepository();
  let now = T0;
  const activity = new LaunchContextActivity({ activity: new LaunchActivity({ repository, clock: () => now }) });
  const reserve = (occurrence) => Launch.reserve({
    id: `la_${occurrence.date.replaceAll('-', '')}`, scopeKey: `scope-${occurrence}`, occurrenceKey: agendaOccurrenceKey('home', occurrence), attempt: 1,
    request: { token: 't', digest: 'd' }, payloadDigest: 'p', snapshot: { launch_id: `la_${occurrence.date.replaceAll('-', '')}` }, executionKey: 'k', now: T0,
  });
  return { repository, activity, reserve, advance: (ms) => { now = new Date(now.getTime() + ms); } };
}

it('a missing store reads as no launch: nothing started', async () => {
  const { activity } = await setup();
  expect(await activity.isBeingLaunched({ householdId: 'home', occurrenceId })).toBe(false);
});

it('isBeingLaunched reads the Launch aggregate: a launch being begun holds its own occurrence only, until it starts or goes stale', async () => {
  const { repository, activity, reserve, advance } = await setup();
  const launch = reserve(occurrenceId);
  await repository.save(launch);
  expect(await activity.isBeingLaunched({ householdId: 'home', occurrenceId })).toBe(true);
  expect(await activity.isBeingLaunched({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') })).toBe(false);
  expect(await activity.isBeingLaunched({ householdId: 'other', occurrenceId })).toBe(false);
  advance(RESERVATION_TTL_MS + 1);
  expect(await activity.isBeingLaunched({ householdId: 'home', occurrenceId })).toBe(false);
});

it('a launch that came back from its item type no longer holds the date', async () => {
  const { repository, activity, reserve } = await setup();
  const launch = reserve(occurrenceId);
  launch.start({ result: { launch_id: launch.id }, now: T0 });
  await repository.save(launch);
  expect(await activity.isBeingLaunched({ householdId: 'home', occurrenceId })).toBe(false);
});
