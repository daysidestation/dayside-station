/**
 * A launch whose return target is not its own list and item could never be read back, so it is
 * refused before anything is written (F1b): through the real agenda provider and LaunchContext.
 */
import { it, expect, afterEach } from 'vitest';
import { createMeetingNightRig } from '../testing/meetingNightRig.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';

let rig;
afterEach(() => rig?.cleanup());

/** The real provider, with its source naming `returnTo` instead of the scope's own list. */
async function rigReturning(returnTo) {
  rig = await createMeetingNightRig({ date: '2030-01-06' });
  const resolve = rig.provider.resolve.bind(rig.provider);
  rig.provider.resolve = async (ref, options) => {
    const source = await resolve(ref, options);
    return { ...source, returnTo: returnTo(source.returnTo) };
  };
  return (await rig.menu({ participantLaunchVersion: 1 })).items[0];
}

it('a reservation whose return target names another occurrence is refused before anything is written', async () => {
  const nextWeek = AgendaContentId.forOccurrence(OccurrenceId.of('series-a', '2030-01-13')).toString();
  const row = await rigReturning((own) => ({ ...own, content_id: nextWeek }));
  await expect(rig.begin({ row, intent: 'new', requestId: 'r1' }))
    .rejects.toMatchObject({ code: 'invalid_document', field: 'return_to', provider: 'agenda', scopeId: 'series-a.occ-2030-01-06' });
  expect(await rig.launches.all()).toEqual([]);
  expect(rig.consumerState.begins).toBe(0);
});

it('rejects a return target outside the authorized activity: another series, or another item', async () => {
  const otherSeries = AgendaContentId.forOccurrence(OccurrenceId.of('series-b', '2030-01-06')).toString();
  const row = await rigReturning((own) => ({ ...own, content_id: otherSeries }));
  await expect(rig.begin({ row, intent: 'new', requestId: 'r1' })).rejects.toMatchObject({ code: 'invalid_document', field: 'return_to' });
  expect(await rig.launches.all()).toEqual([]);
  rig.cleanup();

  const again = await rigReturning((own) => ({ ...own, item_uid: 'another-row' }));
  await expect(rig.begin({ row: again, intent: 'open', requestId: 'r2' })).rejects.toMatchObject({ code: 'invalid_document', field: 'return_to' });
  expect(await rig.launches.all()).toEqual([]);
});
