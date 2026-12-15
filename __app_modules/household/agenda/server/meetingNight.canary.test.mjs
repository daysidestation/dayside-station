/**
 * Standing canary for a meeting night: menu -> launch ref -> begin -> ledger ->
 * ready on the real repository, ledger, provider and projector. A mismatch in
 * id spelling between the menu, the launch scope and the return target fails
 * here (2026-12-13: every launch of a written list returned 422 invalid_document).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createMeetingNightRig } from './testing/meetingNightRig.mjs';
import { toListItem } from '../../../../__capabilities/content-catalog/server/api/list.mjs';

let rig;
afterEach(() => rig?.cleanup());

describe('meeting night', () => {
  it('a written list launches from the TV menu to ready (2026-12-13 regression)', async () => {
    rig = await createMeetingNightRig({});
    const row = (await rig.menu({ participantLaunchVersion: 1 })).items[0];
    const result = await rig.begin({ row, intent: 'open', requestId: 'r1' });
    expect(result.kind).toBe('ready');
    expect(result.return_to.content_id).toBe(rig.occurrenceContentId);
    expect(result.participant_context.participants.map((p) => p.participant_id))
      .toEqual(['parent-1', 'child-1', 'guest:guest-1']);
  });

  it('a retry after a failed begin returns the same launch, not a second one', async () => {
    rig = await createMeetingNightRig({});
    const row = (await rig.menu({ participantLaunchVersion: 1 })).items[0];
    rig.consumerState.failNext = true;
    await expect(rig.begin({ row, intent: 'open', requestId: 'r1' })).rejects.toMatchObject({ code: 'consumer_unavailable' });
    const retried = await rig.begin({ row, intent: 'open', requestId: 'r1' });
    expect(retried.kind).toBe('ready');
    expect(rig.ledgerLaunchIds()).toEqual([retried.launch_id]);
  });

  it('plain fallback seats the occurrence participants, never a fixed list (F5)', async () => {
    rig = await createMeetingNightRig({});
    const row = (await rig.menu({ participantLaunchVersion: null })).items[0];   // device_protocol
    expect(row.participantLaunches).toBeUndefined();
    // What the screen receives: the open action's params, which the item type reads.
    expect(toListItem(row).open.params.participants).toEqual(['parent-1', 'child-1', 'guest:guest-1']);
  });
});
