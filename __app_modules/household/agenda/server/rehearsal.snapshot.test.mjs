/**
 * Friday launch rehearsal, on a read-only snapshot of the live data tree.
 *
 *   AGENDA_REHEARSAL_SNAPSHOT=<dir holding household/...> AGENDA_REHEARSAL_SERIES=<series id> \
 *     npx vitest run --config tests/_infrastructure/config/vitest.config.mjs <this file>
 *
 * Skipped unless AGENDA_REHEARSAL_SNAPSHOT is set, so the gate never runs it.
 * The snapshot is copied to a temp dir first; the original is never touched.
 * It composes the real agenda runtime on the copy, with the real people
 * directory and a consumer registry whose consumers are discovered from the
 * copy's item types (a fake begin answers ready), sets the clock to the coming
 * meeting at 18:00 household time, opens that meeting's screen menu and begins
 * every participant-aware row. Each must be ready with that occurrence's people.
 * Then it runs the Phase 9 held read switch on the copy. Last, on a fresh copy,
 * it adds two bonus meetings at the admin route (one midweek, one on the coming
 * meeting date) and reads them back as the TV and the planner do.
 *
 * A copy taken after the Phase 8 cutover already ran live (its series file
 * exists) skips the cutover's own data-step checks; what they compare is
 * still checked.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { cpSync, mkdtempSync, rmSync, readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { EmbeddedListCodec } from '../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { ListMenuProjector } from '../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import {
  ParticipantConsumerRegistry, LaunchContext,
} from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { PeopleDirectory } from '../../../../__capabilities/household-identity/server/public.mjs';
import { YamlNamedGuestStore } from '../../../../__capabilities/household-identity/server/adapters/index.mjs';
import { createAgendaRuntime } from './composition.mjs';
import { YamlAgendaHousekeeping } from './adapters/housekeeping/YamlAgendaHousekeeping.mjs';
import backfillClosedOccurrences from './adapters/housekeeping/steps/2026-12-15-backfill-closed-occurrences.mjs';
import writeSeriesFromProgram from './adapters/housekeeping/steps/2026-12-16-write-series-from-program.mjs';
import materializerSeries from './adapters/housekeeping/steps/2026-12-16-materializer-series.mjs';
import removeRuntimeLaunchLedgers from './adapters/housekeeping/steps/2026-12-22-remove-runtime-launch-ledgers.mjs';
import reconcileAgain from './adapters/housekeeping/steps/2026-12-23-reconcile-lapsed-legacy-held-again.mjs';
import heldReadsClosed from './adapters/housekeeping/steps/2026-12-23-held-reads-closed.mjs';
import plannerSeries from './adapters/housekeeping/steps/2026-12-30-planner-series.mjs';
import { YamlAgendaSettings } from './adapters/yaml/YamlAgendaSettings.mjs';
import { YamlSeriesRepository } from './adapters/yaml/YamlSeriesRepository.mjs';
import { resolveParticipants } from './application/resolveParticipants.mjs';
import { writtenPlanId } from './testing/writtenListIds.mjs';
import { AgendaContentId, OccurrenceId } from './domain/ids.mjs';
import { LocalDate, instantOf } from './domain/value-objects/LocalDate.mjs';
import { addDays } from '../portable/occurrences.mjs';
import { applyCommand } from '../portable/programCommands.mjs';
import { seriesCommandsFor } from '../portable/seriesCommandsFor.mjs';

const SNAPSHOT = process.env.AGENDA_REHEARSAL_SNAPSHOT;
const SERIES = process.env.AGENDA_REHEARSAL_SERIES;
const REHEARSAL_HOUR = 18;
const readYaml = (file) => yaml.load(readFileSync(file, 'utf8'));
const silent = { info() {}, warn() {}, error() {}, debug() {} };

/** The UTC instant of `date` at `hour`:00 wall time in `timezone`. */
function wallClock(date, hour, timezone) {
  const guess = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(guess).map(({ type, value }) => [type, value]));
  const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess.getTime() - (shown - guess.getTime()));
}

/** The app an authored `open` names, and the path after it: `{appId, path}`, or null. */
function appOf(item) {
  const value = item.open;
  const text = typeof value === 'string' ? value : value?.app;
  if (typeof text !== 'string' || !text) return null;
  const slash = text.indexOf('/');
  return slash < 0 ? { appId: text, path: null } : { appId: text.slice(0, slash), path: text.slice(slash + 1) };
}

/** Item types the copy offers with participants: definition ids whose manifest lists that capability. */
function participantDefinitions(household) {
  const games = path.join(household, 'gaming', 'games');
  const found = new Set();
  for (const definitionId of existsSync(games) ? readdirSync(games) : []) {
    const rulesFile = path.join(games, definitionId, 'rules.yml');
    if (!existsSync(rulesFile)) continue;
    const experience = readYaml(rulesFile)?.experience?.id;
    const manifestFile = path.join(household, 'gaming', 'manifests', `${experience}.yml`);
    if (experience && existsSync(manifestFile) && JSON.stringify(readYaml(manifestFile)).includes('"participants"')) {
      found.add(definitionId);
    }
  }
  return found;
}

function fakeConsumer({ id, version }, appIds) {
  return {
    id, version,
    targets: [...appIds].map((appId) => ({ action: 'open', kind: 'app', appId })),
    describe: () => ({ participantRequirement: 'required', minParticipants: 1, maxParticipants: 64, selectorSupport: ['all', 'explicit'] }),
    prepareSetup: async () => ({
      schema: 'participant-prepared-setup/v1', consumer: { id, version },
      setup: { schema: 'rehearsal-setup/v1', data: {} }, preview: { schema: 'rehearsal-preview/v1', data: {} },
      artifacts: [], confirmation: 'none',
    }),
    begin: async ({ snapshot }) => ({
      schema: 'participant-launch-result/v1', kind: 'ready', launch_id: snapshot.launch_id, consumer: snapshot.consumer,
      snapshot_hash: snapshot.snapshot_hash, participant_context: snapshot.participant_context,
      output: { schema: 'rehearsal-result/v1', data: {} },
    }),
  };
}

describe.skipIf(!SNAPSHOT)('Friday launch rehearsal on a snapshot', () => {
  let dir;
  let household;
  let householdId;
  let timezone;
  let rollover;

  beforeAll(() => {
    if (!SERIES) throw new Error('AGENDA_REHEARSAL_SERIES is required with AGENDA_REHEARSAL_SNAPSHOT');
    dir = mkdtempSync(path.join(tmpdir(), 'agenda-rehearsal-'));
    cpSync(path.join(SNAPSHOT, 'household'), path.join(dir, 'household'), { recursive: true });
    household = path.join(dir, 'household');
    const series = readYaml(path.join(household, 'agendas', 'series', SERIES, 'series.yml'));
    householdId = series.household_id;
    timezone = series.calendar.timezone;
    rollover = series.calendar.rollover || '00:00';
  });
  afterAll(() => dir && rmSync(dir, { recursive: true, force: true }));

  /** Whether the copy was taken after the Phase 8 cutover ran live (its series file exists). */
  const cutOverLive = () => existsSync(path.join(household, 'agendas', `${SERIES}.yml`));

  function compose(clock, logger = silent) {
    const householdFile = path.join(household, 'household.yml');
    const users = existsSync(householdFile) ? (readYaml(householdFile)?.users ?? []) : [];
    const peopleDirectory = new PeopleDirectory({
      householdDirectory: { userIds: () => users, userProfile: () => null },
      guestStore: new YamlNamedGuestStore({ pathForHousehold: () => path.join(household, 'identity', 'named-guests.yml') }),
    });
    const definitions = participantDefinitions(household);
    const bindings = new Map();
    const registry = new ParticipantConsumerRegistry();
    const resolveTarget = async ({ item }) => {
      const app = appOf(item);
      if (!app) return { kind: 'content', source: 'rehearsal', capabilities: {} };
      const target = { kind: 'app', appId: app.appId, ...(app.path ? { definitionId: app.path } : {}) };
      const consumer = bindings.get(app.appId);
      if (consumer && definitions.has(app.path)) target.participantConsumer = { ...consumer };
      return target;
    };
    const configService = {
      getDefaultHouseholdId: () => householdId,
      getHouseholdPath: (relative = '') => path.join(household, relative),
      getHouseholdTimezone: () => timezone,
    };
    const runtime = createAgendaRuntime({
      configService, peopleDirectory, listCodec: EmbeddedListCodec, listProjector: new ListMenuProjector(),
      consumerRegistry: registry, gaming: { resolveTarget, resolveItemImage: async () => null }, logger, clock,
    });
    return { runtime, registry, bindings, peopleDirectory };
  }

  it('side by side (Phase 8): the series model agrees with the planner and the menu on every open date', async () => {
    const ids = { householdId, seriesId: SERIES };
    const probe = compose(() => new Date());
    const { current } = await probe.runtime.program.service.currentMeeting(ids);
    const lines = [];
    const recording = { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }), error: (event, data) => lines.push({ event, data }), debug() {} };
    const { runtime } = compose(() => wallClock(current.date, REHEARSAL_HOUR, timezone), recording);
    await runtime.program.service.table(ids);
    const written = (await runtime.repository.readPlanInSeries({ ...ids, planId: writtenPlanId(current.date) }))?.document;
    if (written) await runtime.program.service.compareMenu(ids, { date: current.date, revision: written.revision });
    const diffs = lines.filter((line) => line.event === 'agenda.occurrence.diff' || line.event === 'agenda.occurrence.compare_failed');
    expect(diffs.map((line) => line.data)).toEqual([]);
    const same = lines.filter((line) => line.event === 'agenda.occurrence.same');
    expect(same.length).toBeGreaterThan(0);
    if (written) expect(same.some((line) => line.data.surface === 'menu')).toBe(true);
    if (cutOverLive()) return;

    // The data step writes the series file and the open dates' files on the copy; a second run writes nothing.
    const ledgerFile = path.join(household, 'agendas', '_housekeeping.yml');
    const ledger = existsSync(ledgerFile) ? readFileSync(ledgerFile, 'utf8') : null;
    const housekeeping = () => new YamlAgendaHousekeeping({
      pathForHousehold: () => household, steps: [writeSeriesFromProgram], logger: recording,
      occurrences: runtime.program.occurrences, seriesModel: new YamlSeriesRepository({ pathForHousehold: () => household }),
      itemTypes: { legacyParameters: () => null },
    });
    const first = await housekeeping().runPending({ householdId });
    expect(first.ran[0].outcome).toBe('done');
    expect(first.ran[0].written).toContain(`${SERIES}.yml`);
    rmSync(path.join(household, 'agendas', '_housekeeping.yml'));
    const second = await housekeeping().runPending({ householdId });
    expect(second.ran[0]).toMatchObject({ outcome: 'noop', written: [] });
    const stored = await new YamlSeriesRepository({ pathForHousehold: () => household }).get(ids);
    expect(stored.items.length).toBeGreaterThan(0);
    // Leave the copy as the launch rehearsal expects it.
    rmSync(path.join(household, 'agendas', `${SERIES}.yml`));
    for (const rel of first.ran[0].written.filter((rel) => rel !== `${SERIES}.yml`)) rmSync(path.join(household, 'agendas', rel));
    rmSync(ledgerFile);
    if (ledger !== null) writeFileSync(ledgerFile, ledger);
  });

  it('every participant-aware row of the coming meeting begins ready with its people', async () => {
    const ids = { householdId, seriesId: SERIES };
    const probe = compose(() => new Date());
    const { current } = await probe.runtime.program.service.currentMeeting(ids);
    const clock = () => wallClock(current.date, REHEARSAL_HOUR, timezone);
    const { runtime, registry, bindings, peopleDirectory } = compose(clock);

    const viewer = { participant_id: 'rehearsal-host', householdId, role: 'host' };
    const menu = await runtime.contentAdapter.getList(AgendaContentId.forCurrent(SERIES).toString(), { viewer, participantLaunchVersion: 1 });
    expect(menu.items.length).toBeGreaterThan(0);
    const written = (await runtime.repository.readPlanInSeries({ ...ids, planId: writtenPlanId(current.date) }))?.document;
    expect(written, `no written list for the coming meeting ${current.date}`).toBeTruthy();

    // Consumers come from what the occurrence binds; the copy's item types decide which targets declare one.
    const items = new Map(written.list.sections.flatMap((section) => section.items).map((item) => [item.uid, item]));
    const appsByConsumer = new Map();
    for (const [uid, binding] of Object.entries(written.activity_settings)) {
      const app = appOf(items.get(uid) ?? {});
      if (!app) continue;
      bindings.set(app.appId, binding.consumer);
      const key = JSON.stringify(binding.consumer);
      appsByConsumer.set(key, new Set([...(appsByConsumer.get(key) ?? []), app.appId]));
    }
    for (const [key, appIds] of appsByConsumer) registry.register({ consumer: fakeConsumer(JSON.parse(key), appIds) });

    // Re-project now that the registry knows the consumers.
    const live = await runtime.contentAdapter.getList(AgendaContentId.forCurrent(SERIES).toString(), { viewer, participantLaunchVersion: 1 });
    expect(live.items.every((row) => !row.disabled), 'a row is greyed out').toBe(true);
    // Every row carries a launch ref (Phase 9: plain rows too); the participant-aware ones are those the occurrence binds.
    const bound = new Set(Object.keys(written.activity_settings).filter((uid) => appOf(items.get(uid) ?? {})));
    const plain = live.items.filter((row) => row.participantLaunches && !bound.has(row.metadata?.uid));
    const launchable = live.items.filter((row) => row.participantLaunches && bound.has(row.metadata?.uid));
    expect(launchable.length).toBe(bound.size);

    const entries = await resolveParticipants({ plan: written, directory: peopleDirectory });
    const service = new LaunchContext({
      registry, providers: [runtime.contextProvider], resolveDirectTarget: async ({ target }) => target, logger: silent,
      repository: runtime.launchRepository, clock,
    });
    for (const [index, row] of launchable.entries()) {
      const [action, ref] = Object.entries(row.participantLaunches)[0];
      const result = await service.begin({ ref, action, requestId: `rehearsal-${index}`, intent: 'new', viewer });
      expect(result.kind, `row ${row.metadata?.uid}`).toBe('ready');
      const selector = written.activity_settings[row.metadata.uid].participants;
      const expected = entries
        .filter((entry) => selector.mode === 'plan' || selector.ids.includes(entry.id))
        .map((entry) => entry.runtimeId);
      expect(result.participant_context.participants.map((p) => p.participant_id), `row ${row.metadata?.uid}`).toEqual(expected);
    }

    // A plain row passes its own target through (one launch path), admitting nothing.
    for (const [index, row] of plain.entries()) {
      const [action, ref] = Object.entries(row.participantLaunches)[0];
      const result = await service.begin({ ref, action, requestId: `rehearsal-plain-${index}`, intent: 'open', viewer });
      expect(result.kind, `row ${row.metadata?.uid}`).toBe('passthrough');
    }
    expect((await runtime.launchRepository.all()).map((launch) => launch.state).sort()).toEqual(launchable.map(() => 'started'));

    // Phase 6: the launches marked the date in its own file, and after its rollover
    // the job's keep pass and close hold it, with the same held values as the old files.
    const occurrenceId = OccurrenceId.of(SERIES, current.date);
    let marked = null;
    for (let tries = 0; tries < 50 && !marked; tries += 1) {
      marked = (await runtime.program.occurrences.get({ householdId, occurrenceId })).launchedAt;
      if (!marked) await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
    if (launchable.length) expect(marked, 'a ready launch marks its date').toBeTruthy();
    const closesAt = instantOf(LocalDate.parse(current.heldOn).addDays(1), rollover, timezone);
    const lines = [];
    const recording = { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }), error: (event, data) => lines.push({ event, data }), debug() {} };
    const next = compose(() => new Date(closesAt.getTime() + 60 * 1000), recording).runtime;
    // As a deploy runs it: housekeeping (the backfill of the held past) before the keep pass and the close.
    const backfill = await new YamlAgendaHousekeeping({
      pathForHousehold: () => household, steps: [backfillClosedOccurrences], logger: silent, occurrences: next.program.occurrences,
    }).runPending({ householdId });
    expect(backfill.ran.map((step) => step.outcome)).not.toContain('failed');
    await next.program.service.keepCurrent(ids);
    const closed = await next.program.closing.execute(ids);
    const outcome = launchable.length ? 'held' : 'lapsed';
    expect(closed.closed).toContainEqual({ occurrenceId: occurrenceId.toString(), outcome, heldLate: false });
    if (launchable.length) {
      const held = (await next.program.occurrences.get({ householdId, occurrenceId })).held;
      expect(held.items.length).toBe(written.list.sections.flatMap((section) => section.items).length);
      await next.program.service.heldValues(ids);
      expect(lines.filter((line) => line.event === 'agenda.held.diff').map((line) => line.data)).toEqual([]);
    }
  });

  it('the launch ledgers (Phase 9): every runtime ledger no open meeting references is archived and deleted; a second run deletes nothing', async () => {
    const runtimeDir = path.join(household, 'agendas', 'runtime');
    const before = existsSync(runtimeDir) ? readdirSync(runtimeDir).sort() : [];
    const ledgerFile = path.join(household, 'agendas', '_housekeeping.yml');
    const ledger = existsSync(ledgerFile) ? readFileSync(ledgerFile, 'utf8') : null;
    const lines = [];
    const recording = { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }), error: (event, data) => lines.push({ event, data }), debug() {} };
    const run = () => new YamlAgendaHousekeeping({ pathForHousehold: () => household, steps: [removeRuntimeLaunchLedgers], logger: recording }).runPending({ householdId });
    const first = (await run()).ran[0];
    expect(['done', 'noop', 'pending']).toContain(first.outcome);
    const kept = existsSync(runtimeDir) ? readdirSync(runtimeDir).sort() : [];
    const waiting = lines.filter((line) => line.event === 'agenda.housekeeping.pending').map((line) => line.data.path.slice('runtime/'.length)).sort();
    // Only a ledger an open meeting references is left, and each one left says why.
    expect(kept).toEqual(waiting);
    for (const name of before.filter((entry) => !kept.includes(entry))) {
      expect(existsSync(path.join(household, 'agendas', '_archive', removeRuntimeLaunchLedgers.id, 'runtime', name)), name).toBe(true);
    }
    if (existsSync(ledgerFile)) rmSync(ledgerFile);
    const second = (await run()).ran[0];
    expect(second.deleted).toEqual([]);
    if (ledger !== null) writeFileSync(ledgerFile, ledger);
    else if (existsSync(ledgerFile)) rmSync(ledgerFile);
  });

  // Before the held read switch, as the cutover leaves the copy cut over.
  it('the cutover (Phase 8): with the series files read, the planner and the written lists are as before, and nothing is rewritten', async () => {
    if (cutOverLive()) return;
    const ids = { householdId, seriesId: SERIES };
    const probe = compose(() => new Date());
    const { current } = await probe.runtime.program.service.currentMeeting(ids);
    const clock = () => wallClock(current.date, REHEARSAL_HOUR, timezone);
    const before = compose(clock).runtime;
    const legacyTable = await before.program.service.table(ids);
    const lists = () => readdirSync(path.join(household, 'agendas', 'series', SERIES, 'plans')).filter((name) => name.endsWith('.yml')).sort()
      .map((name) => [name, readFileSync(path.join(household, 'agendas', 'series', SERIES, 'plans', name), 'utf8')]);
    await before.program.service.keepCurrent(ids);
    const listsBefore = lists();

    const lines = [];
    const recording = { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }), error: (event, data) => lines.push({ event, data }), debug() {} };
    const after = compose(clock, recording).runtime;
    const steps = await new YamlAgendaHousekeeping({
      pathForHousehold: () => household, steps: [writeSeriesFromProgram, materializerSeries], logger: recording,
      occurrences: after.program.occurrences, seriesModel: new YamlSeriesRepository({ pathForHousehold: () => household }),
      itemTypes: { legacyParameters: () => null },
    }).runPending({ householdId });
    expect(steps.ran.map((step) => step.outcome)).toEqual(['done', 'done']);
    await after.program.service.syncFromProgram(ids);
    const seriesTable = await after.program.service.table(ids);
    expect(seriesTable.dateChanges).toBe(true);
    // Under the flag each open row also names its series item (`itemId`), for the planner's date changes.
    const withoutItemIds = (columns) => columns.map((column) => ({ ...column, rows: column.rows.map(({ itemId, ...row }) => row) }));
    expect(withoutItemIds(seriesTable.columns)).toEqual(legacyTable.columns);
    await after.program.service.keepCurrent(ids);
    expect(lists()).toEqual(listsBefore);
    const bad = lines.filter((line) => ['agenda.occurrence.series_read_failed', 'agenda.series.sync_failed', 'agenda.occurrence.diff'].includes(line.event));
    expect(bad.map((line) => line.data)).toEqual([]);
  });

  // Last: the Phase 9 held read switch, as a deploy runs it (housekeeping before the keep pass and the close).
  it('the held read switch (Phase 9): both steps complete, the planner table and the lists are as before, and no held diff', async () => {
    const ids = { householdId, seriesId: SERIES };
    const probe = compose(() => new Date());
    const { current } = await probe.runtime.program.service.currentMeeting(ids);
    // The launch rehearsal held the coming meeting on the copy; read the day after it closed.
    const closesAt = instantOf(LocalDate.parse(current.heldOn).addDays(1), rollover, timezone);
    const clock = () => new Date(closesAt.getTime() + 60 * 1000);
    const lines = [];
    const recording = { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }), error: (event, data) => lines.push({ event, data }), debug() {} };
    const before = compose(clock, recording).runtime;
    await before.program.service.keepCurrent(ids);
    await before.program.closing.execute(ids);
    // Every held column, not only the default window: from the first date the held history holds.
    const heldSince = Object.keys(readYaml(path.join(household, 'agendas', 'series', SERIES, 'history.yml'))?.held ?? {}).sort()[0] ?? current.date;
    const weeks = Math.ceil((Date.parse(current.date) - Date.parse(heldSince)) / (7 * 24 * 3600 * 1000));
    const window = { ...ids, from: heldSince, count: weeks + 4 };
    const legacyTable = await before.program.service.table(window);
    expect(legacyTable.columns.filter((column) => column.held && column.rows.length).length).toBeGreaterThan(0);
    const legacyHeld = await before.program.service.heldValues(ids);
    const plans = path.join(household, 'agendas', 'series', SERIES, 'plans');
    const lists = () => readdirSync(plans).filter((name) => name.endsWith('.yml')).sort().map((name) => [name, readFileSync(path.join(plans, name), 'utf8')]);
    const listsBefore = lists();

    const steps = await new YamlAgendaHousekeeping({
      pathForHousehold: () => household, steps: [reconcileAgain, heldReadsClosed], logger: recording, occurrences: before.program.occurrences,
    }).runPending({ householdId });
    expect(steps.ran.map((step) => step.stepId)).toEqual([reconcileAgain.id, heldReadsClosed.id]);
    expect(steps.ran.map((step) => step.outcome)).not.toContain('failed');
    expect(steps.ran[1].outcome).toBe('done');
    const ledger = readYaml(path.join(household, 'agendas', '_housekeeping.yml'));
    expect(Object.keys(ledger.steps)).toEqual(expect.arrayContaining([reconcileAgain.id, heldReadsClosed.id]));
    expect(new YamlAgendaSettings({ pathForHousehold: () => household, logger: silent }).heldReads(householdId)).toBe('closed');

    const after = compose(clock, recording).runtime;
    const closedTable = await after.program.service.table(window);
    // A held cell shows what its date file froze: title, label, image and the value played, with the row's
    // action (not playback options, and no value on an off row).
    const frozen = (row) => {
      const item = {};
      for (const key of ['title', 'label', 'image']) if (row.item?.[key]) item[key] = row.item[key];
      if (row.state === 'on' && row.item?.input) item.input = row.item.input;
      return { ...row, item };
    };
    const asFrozen = (table) => table.columns.map((column) => (column.held ? { ...column, rows: column.rows.map(frozen) } : column));
    expect(asFrozen(closedTable)).toEqual(asFrozen(legacyTable));
    expect(closedTable.columns.filter((column) => !column.held)).toEqual(legacyTable.columns.filter((column) => !column.held));
    expect(await after.program.service.heldValues(ids)).toEqual(legacyHeld);
    await after.program.service.keepCurrent(ids);
    await after.program.closing.execute(ids);
    expect(lists()).toEqual(listsBefore);
    const bad = lines.filter((line) => ['agenda.held.diff', 'agenda.held.compare_failed', 'agenda.held.closed_unreadable', 'agenda.occurrence.series_read_failed'].includes(line.event));
    expect(bad.map((line) => ({ event: line.event, ...line.data }))).toEqual([]);
    expect(lines.some((line) => line.event === 'agenda.held.same')).toBe(true);
    // For the report: every held cell difference the frozen view hides.
    const differences = [];
    legacyTable.columns.filter((column) => column.held).forEach((column) => {
      const closedColumn = closedTable.columns.find((entry) => entry.date === column.date);
      for (const row of column.rows) {
        const other = closedColumn.rows.find((entry) => entry.rowId === row.rowId);
        if (JSON.stringify(other) !== JSON.stringify(row)) differences.push({ date: column.date, rowId: row.rowId, state: row.state, legacy: row.item, closed: other?.item ?? null });
      }
    });
    if (process.env.AGENDA_REHEARSAL_REPORT) writeFileSync(process.env.AGENDA_REHEARSAL_REPORT, JSON.stringify({ differences }, null, 1));
  });

  it('the planner on the series (Phase 10): the cutover step, then the table and the lists as before, and back by the rollback', async () => {
    // A fresh copy: the tests above launched and closed the coming meeting on theirs.
    household = path.join(dir, 'planner', 'household');
    cpSync(path.join(SNAPSHOT, 'household'), household, { recursive: true });
    const ids = { householdId, seriesId: SERIES };
    const settings = readYaml(path.join(household, 'agendas', 'config.yml')) ?? {};
    // The cutover needs the series reads on: a copy without them would pass this case vacuously.
    expect(settings).toMatchObject({ materializer: 'series', held_reads: 'closed' });
    const coming = (await compose(() => new Date()).runtime.program.service.currentMeeting(ids)).current.date;
    const clock = () => wallClock(addDays(coming, -2), 12, timezone);
    const lines = [];
    const recording = { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }), error: (event, data) => lines.push({ event, data }), debug() {} };
    const seriesDir = path.join(household, 'agendas', 'series', SERIES);
    const plans = path.join(seriesDir, 'plans');
    const lists = () => readdirSync(plans).filter((name) => name.endsWith('.yml')).sort().map((name) => [name, readFileSync(path.join(plans, name), 'utf8')]);
    const programBytes = () => readFileSync(path.join(seriesDir, 'program.yml'), 'utf8');
    // Tokens aside (the program's revision, the series ETag, the program itself, which is compared on its own).
    const withoutTokens = (table) => {
      const { revision, program, planner: _planner, itemIds, series: { etag, ...series }, ...rest } = table;
      return { ...rest, series };
    };

    const stored = readYaml(path.join(household, 'agendas', `${SERIES}.yml`));
    const liveParameters = ({ rowId }) => {
      const slug = stored.itemAliases?.[rowId] ?? rowId;
      const defaults = stored.items.find((item) => item.id === slug)?.defaults;
      return defaults ? { schemaVersion: defaults.schemaVersion, item: defaults.item, perParticipant: defaults.perParticipant } : null;
    };
    const before = compose(clock, recording).runtime;
    await before.program.service.keepCurrent(ids);
    const tableBefore = await before.program.service.table(ids);
    const listsBefore = lists();
    const programBefore = programBytes();

    const steps = await new YamlAgendaHousekeeping({
      pathForHousehold: () => household, steps: [plannerSeries], logger: recording,
      occurrences: before.program.occurrences, seriesModel: new YamlSeriesRepository({ pathForHousehold: () => household }),
      // The item types as live answers them: the copy's registry has no bindings, so each row's settings read as
      // the parameters the live series file already holds for its item.
      itemTypes: { legacyParameters: liveParameters },
    }).runPending({ householdId });
    expect(steps.ran.map((step) => step.outcome), JSON.stringify(lines.filter((line) => line.event === 'agenda.housekeeping.pending').map((line) => line.data))).toEqual(['done']);
    expect(new YamlAgendaSettings({ pathForHousehold: () => household, logger: silent }).planner(householdId)).toBe('series');

    const after = compose(clock, recording).runtime;
    const tableAfter = await after.program.service.table(ids);
    expect(withoutTokens(tableAfter)).toEqual(withoutTokens(tableBefore));
    expect(tableAfter.program).toEqual((({ revision, ...rest }) => rest)(tableBefore.program));
    await after.program.service.keepCurrent(ids);
    await after.program.service.rewriteLists(ids);
    expect(lists()).toEqual(listsBefore);
    expect(programBytes()).toBe(programBefore);

    // What reading the table costs on the series (the projection runs on every read).
    const started = performance.now();
    for (let i = 0; i < 5; i += 1) await after.program.service.table(ids);
    const tableMs = (performance.now() - started) / 5;

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { sub: 'rehearsal-host', roles: ['parent'] }; next(); });
    app.use('/agendas', after.adminRouter);

    // A planner edit as the planner's screen sends it (PR 1b): a note on the coming meeting, as series commands
    // with its words; it lands in the date file and the table, and its undo puts the lists back as they were.
    const shown = (await request(app).get(`/agendas/${SERIES}/table`)).body;
    const note = { op_id: 'op-rehearsal-note', type: 'set-note', date: coming, note: 'Rehearsal note' };
    const edited = applyCommand(shown.program, note, { currentDate: shown.current.date, calendar: shown.series.calendar }).program;
    const commands = seriesCommandsFor({ before: shown.program, after: edited, seriesId: SERIES, from: shown.current.date, itemIds: shown.itemIds });
    expect(commands).toEqual([{ aggregate: `${SERIES}/${coming}`, type: 'setNote', value: 'Rehearsal note' }]);
    const sent = await request(app).post(`/agendas/${SERIES}/commands`).set('X-Dayside-Client', 'rehearsal').send({ op_id: note.op_id, commands, said: { type: 'set-note', date: coming } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect((await request(app).get(`/agendas/${SERIES}/table`)).body.program.occurrences[coming]?.note).toBe('Rehearsal note');
    const journal = (await request(app).get(`/agendas/${SERIES}/journal`).query({ date: coming })).body.entries;
    expect(journal.find((entry) => entry.op_id === note.op_id)).toMatchObject({ said: { type: 'set-note' }, device: 'rehearsal' });
    expect((await request(app).post(`/agendas/${SERIES}/commands/${note.op_id}/undo`).send({})).status).toBe(200);
    expect(lists()).toEqual(listsBefore);

    // The rollback, as the admin action: the program rebuilt from the series files says what it said.
    const back = await request(app).post('/agendas/settings/planner').send({ planner: 'program' });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(readdirSync(path.join(household, 'agendas', '_archive')).some((name) => name.startsWith('planner-'))).toBe(true);
    const rebuilt = readYaml(path.join(seriesDir, 'program.yml'));
    expect({ ...rebuilt, revision: 0 }).toEqual({ ...yaml.load(programBefore), revision: 0 });
    expect(lists()).toEqual(listsBefore);

    const bad = lines.filter((line) => ['agenda.occurrence.diff', 'agenda.held.diff', 'agenda.series.sync_failed', 'agenda.occurrence.series_read_failed', 'agenda.occurrence.write_failed', 'agenda.planner.projection_invalid', 'agenda.housekeeping.still_pending'].includes(line.event));
    expect(bad.map((line) => ({ event: line.event, ...line.data }))).toEqual([]);
    if (process.env.AGENDA_REHEARSAL_REPORT) {
      writeFileSync(`${process.env.AGENDA_REHEARSAL_REPORT}.planner.json`, JSON.stringify({ tableMs, notProjected: lines.filter((line) => line.event === 'agenda.planner.not_projected').map((line) => line.data) }, null, 1));
    }
  });

  it('bonus meetings (Phase 9): added at the route on a fresh copy, each with its own list; the TV and the planner read them', async () => {
    // A fresh copy: the tests above launched and closed the coming meeting on theirs.
    household = path.join(dir, 'bonus', 'household');
    cpSync(path.join(SNAPSHOT, 'household'), household, { recursive: true });
    const ids = { householdId, seriesId: SERIES };
    const settings = readYaml(path.join(household, 'agendas', 'config.yml')) ?? {};
    if (settings.materializer !== 'series' || settings.held_reads !== 'closed') return;
    const coming = (await compose(() => new Date()).runtime.program.service.currentMeeting(ids)).current.date;
    const clock = () => wallClock(addDays(coming, -2), 12, timezone);
    const lines = [];
    const recording = { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }), error: (event, data) => lines.push({ event, data }), debug() {} };
    const { runtime } = compose(clock, recording);
    const before = await runtime.program.service.table(ids);
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { sub: 'rehearsal-host', roles: ['parent'] }; next(); });
    app.use('/agendas', runtime.adminRouter);
    const add = (opId, date, basis) => request(app).post(`/agendas/${SERIES}/occurrences`).send({ op_id: opId, date, basis });

    const midweek = await add('rehearsal-bonus-1', addDays(coming, -1), 'template');
    expect(midweek.status, JSON.stringify(midweek.body)).toBe(201);
    const sameDay = await add('rehearsal-bonus-2', coming, 'empty');
    expect(sameDay.status, JSON.stringify(sameDay.body)).toBe(201);
    const midweekId = midweek.body.results[0].occurrenceId;
    const sameDayId = sameDay.body.results[0].occurrenceId;
    expect(midweekId).toBe(`${SERIES}/${addDays(coming, -1)}`);
    expect(sameDayId).toBe(`${SERIES}/${coming}-1`);
    const listOf = (occurrenceId) => runtime.repository.readPlanInSeries({ ...ids, planId: OccurrenceId.parse(occurrenceId).legacyPlanId() });
    const written = (await listOf(midweekId))?.document;
    expect(written?.list.sections.flatMap((section) => section.items).length).toBeGreaterThan(0);

    // The TV: the midweek bonus is the meeting, its rows launch against it; the coming meeting's list is as it was.
    expect((await runtime.program.service.currentMeeting(ids)).current.occurrenceId).toBe(midweekId);
    const viewer = { participant_id: 'rehearsal-host', householdId, role: 'host' };
    const menu = await runtime.contentAdapter.getList(AgendaContentId.forCurrent(SERIES).toString(), { viewer, participantLaunchVersion: 1 });
    const refs = menu.items.filter((row) => row.participantLaunches).map((row) => Object.values(row.participantLaunches)[0].ref);
    expect(refs.length).toBeGreaterThan(0);
    expect(new Set(refs.map((ref) => runtime.contextProvider.codec.decode(ref).occurrenceId))).toEqual(new Set([midweekId]));

    // The planner: both bonus columns, each once; every other column is where it was, the held ones unchanged.
    const after = await runtime.program.service.table(ids);
    const keys = after.columns.map((column) => column.occurrenceId ?? column.date);
    expect(keys.filter((key) => key === midweekId || key === sameDayId)).toEqual([midweekId, sameDayId]);
    expect(new Set(keys).size).toBe(keys.length);
    expect(after.columns.filter((column) => !column.bonus).map((column) => column.date)).toEqual(before.columns.map((column) => column.date));
    expect(after.columns.filter((column) => column.held && !column.bonus)).toEqual(before.columns.filter((column) => column.held));
    const failures = lines.filter((line) => ['agenda.occurrence.series_read_failed', 'agenda.occurrence.write_failed', 'agenda.series.sync_failed', 'agenda.held.diff'].includes(line.event));
    expect(failures.map((line) => [line.event, line.data?.code ?? null])).toEqual([]);
  });
});
