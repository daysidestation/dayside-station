/**
 * Standing canary for a meeting night: menu -> launch ref -> begin -> ledger ->
 * ready on the real repository, ledger, provider and projector. A mismatch in
 * id spelling between the menu, the launch scope and the return target fails
 * here (2026-12-13: every launch of a written list returned 422 invalid_document).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createMeetingNightRig } from './testing/meetingNightRig.mjs';
import { AgendaContentId, OccurrenceId } from './domain/ids.mjs';
import { toListItem } from '../../../../__capabilities/content-catalog/server/api/list.mjs';
import { LocalDate } from './domain/value-objects/LocalDate.mjs';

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

  it('a launch does not wait behind a planner edit', async () => {
    rig = await createMeetingNightRig({});
    const row = (await rig.menu({ participantLaunchVersion: 1 })).items[0];
    let release;
    const edit = rig.repository.withSeriesLane(
      rig.repository.laneKey('home', rig.seriesId),
      () => new Promise((resolve) => { release = resolve; }),
    );
    try {
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('the launch waited for the edit')), 1000));
      const result = await Promise.race([rig.begin({ row, intent: 'open', requestId: 'r1' }), timeout]);
      expect(result.kind).toBe('ready');
    } finally {
      release?.();
      await edit;
    }
  });

  it('two concurrent opens admit one launch (Review Focus 4)', async () => {
    rig = await createMeetingNightRig({});
    const row = (await rig.menu({ participantLaunchVersion: 1 })).items[0];
    const [phone, tv] = await Promise.all([
      rig.begin({ row, intent: 'open', requestId: 'phone' }),
      rig.begin({ row, intent: 'open', requestId: 'tv' }),
    ]);
    expect(phone.kind).toBe('ready');
    expect(tv.launch_id).toBe(phone.launch_id);
    expect(rig.ledgerLaunchIds()).toEqual([phone.launch_id]);
  });

  it('after a refused begin, the next open admits a fresh launch', async () => {
    rig = await createMeetingNightRig({});
    const row = (await rig.menu({ participantLaunchVersion: 1 })).items[0];
    const resolve = rig.provider.resolve.bind(rig.provider);
    let wrongOnce = true;
    rig.provider.resolve = async (...input) => {
      const source = await resolve(...input);
      if (!wrongOnce) return source;
      wrongOnce = false;
      const nextWeek = AgendaContentId.forOccurrence(OccurrenceId.of(rig.seriesId, '2030-01-13')).toString();
      return { ...source, returnTo: { ...source.returnTo, content_id: nextWeek } };
    };
    await expect(rig.begin({ row, intent: 'open', requestId: 'r1' })).rejects.toMatchObject({ code: 'invalid_document' });
    expect(rig.ledgerLaunchIds()).toEqual([]);
    const fresh = await rig.begin({ row, intent: 'open', requestId: 'r2' });
    expect(fresh.kind).toBe('ready');
    expect(rig.consumerState.begins).toBe(1);
    expect(rig.ledgerLaunchIds()).toEqual([fresh.launch_id]);
  });

  it('a menu opened before a background write still launches (F2)', async () => {
    rig = await createMeetingNightRig({
      items: [
        { uid: 'row-a', title: 'Item A', input: 'app:item-type-a', action: 'Open' },
        { uid: 'row-b', title: 'Item B', input: 'app:plain-app', action: 'Open', binding: null },
      ],
    });
    const row = (await rig.menu()).items[0];
    // The job rewrites the list behind the open menu: a new revision, and an unrelated item changed.
    const written = rig.rewriteList((plan) => {
      plan.list.sections[0].items.find((item) => item.uid === 'row-b').title = 'Item B, renamed';
    });
    expect(written.revision).toBe(2);
    const result = await rig.begin({ row, intent: 'open', requestId: 'r1' });
    expect(result.kind).toBe('ready');
    expect(result.return_to.content_id).toBe(rig.occurrenceContentId);
    expect(result.participant_context.participants.map((p) => p.participant_id))
      .toEqual(['parent-1', 'child-1', 'guest:guest-1']);
    // The menu opened after the write hands out the very same reference.
    const reopened = (await rig.menu()).items.find((entry) => entry.metadata?.uid === 'row-a');
    expect(reopened.participantLaunches.open.ref).toBe(row.participantLaunches.open.ref);
  });

  it('a moved occurrence keeps one id from menu to ledger', async () => {
    // The 2030-01-06 meeting is held on Monday 2030-01-07; the TV opens on the Monday.
    rig = await createMeetingNightRig({ occurrences: { '2030-01-06': { held_on: '2030-01-07' } }, now: '2030-01-07T18:00:00Z' });
    const menu = await rig.screenMenu({ participantLaunchVersion: 1 });
    expect(menu.id).toBe(rig.occurrenceContentId);
    const row = menu.items[0];
    const ref = row.participantLaunches.open;
    const source = await rig.provider.resolve(ref.ref, { viewer: {} });
    const result = await rig.begin({ row, intent: 'open', requestId: 'r1' });
    expect(result.kind).toBe('ready');
    expect(OccurrenceId.parse(source.scope.id).equals(rig.occurrence)).toBe(true);
    expect(AgendaContentId.parse(result.return_to.content_id).occurrence.equals(rig.occurrence)).toBe(true);
    expect(rig.ledgerScopes()).toEqual([`runtime/${rig.occurrence.legacyScopeId()}`]);
  });

  it('a nameless seat is left out and logged; the rest launch (anonymous slots become guests)', async () => {
    const lines = [];
    const logger = { info() {}, warn: (event, data) => lines.push([event, data]), error() {}, debug() {} };
    rig = await createMeetingNightRig({ anonymous: ['slot-1'], logger });
    const row = (await rig.menu()).items[0];
    const result = await rig.begin({ row, intent: 'open', requestId: 'r1' });
    expect(result.kind).toBe('ready');
    expect(result.participant_context.participants.map((p) => p.participant_id)).toEqual(['parent-1', 'child-1', 'guest:guest-1']);
    expect(lines.filter(([event]) => event === 'agenda.participant.unnamed')).toHaveLength(1);
  });

  it('a person the directory no longer knows is dropped with a warning and the item still launches (Review Focus 1)', async () => {
    const lines = [];
    const logger = { info() {}, warn: (event, data) => lines.push([event, data]), error() {}, debug() {} };
    rig = await createMeetingNightRig({ logger, known: ['user:parent-1', 'user:child-1'] });
    const row = (await rig.menu()).items[0];
    const result = await rig.begin({ row, intent: 'open', requestId: 'r1' });
    expect(result.kind).toBe('ready');
    expect(result.participant_context.participants.map((p) => p.participant_id)).toEqual(['parent-1', 'child-1']);
    expect(lines).toContainEqual(['agenda.participant.unresolved', expect.objectContaining({ ref: 'guest:guest-1' })]);
  });

  it('the ready log names the launch scope, so a deploy can compare ledger spellings', async () => {
    const lines = [];
    const logger = { info: (event, data) => lines.push([event, data]), warn() {}, error() {}, debug() {} };
    rig = await createMeetingNightRig({ logger });
    const row = (await rig.menu({ participantLaunchVersion: 1 })).items[0];
    const result = await rig.begin({ row, intent: 'open', requestId: 'r1' });
    const ready = lines.filter(([event]) => event === 'participant.launch.ready').map(([, data]) => data);
    expect(ready).toEqual([expect.objectContaining({ launchId: result.launch_id, scopeProvider: 'agenda', scopeId: rig.occurrence.legacyScopeId() })]);
  });

  it('every address form a screen sends reaches the same list', async () => {
    rig = await createMeetingNightRig({});
    const { seriesId, occurrence } = rig;
    const forms = [seriesId, AgendaContentId.forSeries(seriesId).toString(), AgendaContentId.forCurrent(seriesId).path(), AgendaContentId.forOccurrence(occurrence).path()];
    for (const address of forms) {
      const menu = await rig.list(address);
      expect(menu.items.map((row) => row.metadata?.uid), address).toEqual(['row-a']);
    }
    await expect(rig.list(`${seriesId}.x/current`)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('no row ever carries a fixed participant list; every host surface gets the one launch path (F5, final)', async () => {
    rig = await createMeetingNightRig({});
    for (const participantLaunchVersion of [1, null]) {
      const row = (await rig.menu({ participantLaunchVersion })).items[0];
      expect(row.participantLaunches?.open?.provider).toBe('agenda');
      // What the screen receives: no people ride on the ordinary action.
      expect(toListItem(row).open?.params?.participants).toBeUndefined();
      const result = await rig.begin({ row, intent: 'open', requestId: `r-${participantLaunchVersion}` });
      expect(result.participant_context.participants.map((p) => p.participant_id)).toEqual(['parent-1', 'child-1', 'guest:guest-1']);
    }
  });

  it('a plain row launches through BeginLaunch and plays the same target', async () => {
    rig = await createMeetingNightRig({ items: [{ uid: 'row-b', title: 'Item B', input: 'app:plain-app', action: 'Open', binding: null }], plainTarget: true });
    const row = (await rig.menu()).items[0];
    // One launch path: the plain row carries a launch reference like any other row, and keeps its ordinary action.
    expect(row.participantLaunches?.open?.provider).toBe('agenda');
    expect(toListItem(row).open).toBeTruthy();
    expect(toListItem(row).open?.params?.participants).toBeUndefined();
    expect(await rig.inspect({ row })).toMatchObject({ ready: true, confirmation: 'none', passthrough: true, consumer: null });
    const result = await rig.begin({ row, intent: 'open', requestId: 'r1' });
    expect(result).toEqual({ schema: 'participant-launch-result/v1', kind: 'passthrough', action: 'open', target: { kind: 'app', appId: 'plain-app' } });
    // Nothing is admitted to the ledger for a plain row.
    expect(rig.ledgerLaunchIds()).toEqual([]);
  });

  it('a night where only plain rows played closes held', async () => {
    rig = await createMeetingNightRig({ items: [{ uid: 'row-b', title: 'Item B', input: 'app:plain-app', action: 'Open', binding: null }], plainTarget: true });
    const row = (await rig.menu()).items[0];
    await rig.begin({ row, intent: 'open', requestId: 'r1' });
    await rig.launchesMarked();
    const marked = await rig.occurrenceRepository.get({ householdId: 'home', occurrenceId: rig.occurrence });
    expect(marked.launchedAt).not.toBeNull();
    expect(marked.outcomeAtClose()).toBe('held');
  });

  it('a ready launch marks its occurrence launched in its own date file, so the date holds after a redeploy', async () => {
    rig = await createMeetingNightRig({});
    const row = (await rig.menu()).items[0];
    expect((await rig.occurrenceRepository.get({ householdId: 'home', occurrenceId: rig.occurrence })).launchedAt).toBeNull();
    await rig.begin({ row, intent: 'open', requestId: 'r1' });
    await rig.launchesMarked();
    const marked = await rig.occurrenceRepository.get({ householdId: 'home', occurrenceId: rig.occurrence });
    expect(marked.launchedAt).not.toBeNull();
    expect(marked.outcomeAtClose()).toBe('held');
  });

  it('a launch on a closed occurrence is refused', async () => {
    rig = await createMeetingNightRig({});
    const row = (await rig.menu()).items[0];
    const occurrence = await rig.occurrenceRepository.get({ householdId: 'home', occurrenceId: rig.occurrence });
    occurrence.close('lapsed', { at: new Date('2030-01-07T03:00:00Z'), on: LocalDate.parse('2030-01-07') });
    await rig.occurrenceRepository.save({ householdId: 'home', occurrence, expectedVersion: occurrence.version });
    await expect(rig.begin({ row, intent: 'open', requestId: 'r1' })).rejects.toMatchObject({ code: 'agenda_not_launchable', message: 'This meeting is closed' });
    expect(rig.consumerState.begins).toBe(0);
    expect(rig.ledgerLaunchIds()).toEqual([]);
  });

  describe('built on the series files (Phase 8 cutover)', () => {
    it('the list the TV reads is written from the series files and launches to ready', async () => {
      rig = await createMeetingNightRig({ fromSeries: true });
      const written = await rig.repository.readPlanInSeries({ householdId: 'home', seriesId: rig.seriesId, planId: rig.occurrence.legacyPlanId() });
      expect(written.document.written_from.digest).not.toBe('sha256:rig');
      const screen = await rig.screenMenu({ participantLaunchVersion: 1 });
      const row = screen.items[0];
      const result = await rig.begin({ row, intent: 'open', requestId: 'r1' });
      expect(result.kind).toBe('ready');
      expect(result.return_to.content_id).toBe(rig.occurrenceContentId);
      expect(result.participant_context.participants.map((p) => p.participant_id))
        .toEqual(['parent-1', 'child-1', 'guest:guest-1']);
      expect(rig.ledgerScopes()).toHaveLength(1);
    });

    it('a date\'s own item reaches the TV, and a hidden one leaves it, with the launch still ready', async () => {
      rig = await createMeetingNightRig({
        fromSeries: true,
        items: [
          { uid: 'row-a', title: 'Item A', input: 'app:item-type-a', action: 'Open' },
          { uid: 'row-b', title: 'Item B', input: 'video:1', action: 'Play', binding: null },
        ],
      });
      await rig.seriesChange(
        { type: 'addItem', item: { title: 'Visitor talk', target: 'video:77', action: 'Play' } },
        { type: 'hide', itemId: 'item-b' },
      );
      const screen = await rig.screenMenu({ participantLaunchVersion: 1 });
      expect(screen.items.map((item) => item.label ?? item.title)).toEqual(['Item A', 'Visitor talk']);
      const result = await rig.begin({ row: screen.items[0], intent: 'open', requestId: 'r1' });
      expect(result.kind).toBe('ready');
    });

    it('a moved meeting keeps one id from menu to ledger (Review Focus 2, on the series files)', async () => {
      rig = await createMeetingNightRig({ fromSeries: true, occurrences: { '2030-01-06': { held_on: '2030-01-07' } }, now: '2030-01-07T18:00:00Z' });
      const menu = await rig.screenMenu({ participantLaunchVersion: 1 });
      expect(menu.id).toBe(rig.occurrenceContentId);
      const row = menu.items[0];
      const source = await rig.provider.resolve(row.participantLaunches.open.ref, { viewer: {} });
      const result = await rig.begin({ row, intent: 'open', requestId: 'r1' });
      expect(result.kind).toBe('ready');
      expect(OccurrenceId.parse(source.scope.id).equals(rig.occurrence)).toBe(true);
      expect(AgendaContentId.parse(result.return_to.content_id).occurrence.equals(rig.occurrence)).toBe(true);
      expect(rig.ledgerScopes()).toEqual([`runtime/${rig.occurrence.legacyScopeId()}`]);
    });
  });
});
