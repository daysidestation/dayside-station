/**
 * Meeting-night rig: one written list on a temp household, launched the way the
 * installed server launches it. The repository, launch repository (the launch
 * context's runtime store, Phase 9), ref codec, context provider, menu projector,
 * list projector, launch context and item-type registry are the real ones; only the people directory, the target resolver and
 * the item-type consumer are fakes. Later phases change the rig's internals only.
 */
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import {
  createTempDir, deleteDir, ensureDir, readDirectory, readTextFromPath, writeFile,
} from '#system/utils/FileIO.mjs';
import { EmbeddedListCodec } from '../../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { ListMenuProjector } from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import {
  LAUNCH_ACTIONS, ItemTypeRegistry, LaunchContext,
} from '../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { RuntimeLaunchRepository } from '../../../../../__capabilities/content-catalog/server/adapters/persistence/RuntimeLaunchRepository.mjs';
import { YamlAgendaRepository } from '../adapters/YamlAgendaRepository.mjs';
import { AgendaLaunchRefCodec } from '../adapters/AgendaLaunchRefCodec.mjs';
import { AgendaParticipantContextProvider } from '../application/AgendaParticipantContextProvider.mjs';
import { AgendaMenuProjector } from '../application/AgendaMenuProjector.mjs';
import { ResolveLaunchSource } from '../application/usecases/ResolveLaunchSource.mjs';
import { WrittenListItems } from '../application/launchEntries.mjs';
import { ConsumerRegistryItemTypes } from '../adapters/itemTypes/ConsumerRegistryItemTypes.mjs';
import { PeopleDirectoryParticipants } from '../adapters/launchSource/PeopleDirectoryParticipants.mjs';
import { WEEKDAYS, currentOccurrence } from '../../portable/occurrences.mjs';
import { AgendaContentAdapter } from '../adapters/AgendaContentAdapter.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { MarkOccurrenceLaunched } from '../application/usecases/MarkOccurrenceLaunched.mjs';
import { SeriesSerialization } from '../application/SeriesSerialization.mjs';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { OccurrenceWriter } from '../application/OccurrenceWriter.mjs';
import { SeriesColumns } from '../application/usecases/SeriesColumns.mjs';
import { SyncSeriesFromProgram } from '../application/usecases/SyncSeriesFromProgram.mjs';

const HOUSEHOLD = 'home';
const SERIES = 'series-a';
const DEFAULT_DATE = '2030-01-06';
const DEFAULT_PARTICIPANTS = ['user:parent-1', 'user:child-1', 'guest:guest-1'];
const CONSUMER = { id: 'item-type-a', version: 1 };

/** "user:parent-1" -> "Parent 1"; the fake directory's display names. */
function displayName(ref) {
  const id = ref.slice(ref.indexOf(':') + 1);
  return id.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join(' ');
}

/** The id each roster entry carries in the written list. */
const entryIdOf = (index) => `entry-${index + 1}`;

function fakeDirectory(participants) {
  const known = new Set(participants);
  // `participants` here is who the directory still knows.
  return {
    async resolve({ person }) {
      const ref = `${person.kind}:${person.id}`;
      return known.has(ref) ? { display: { name: displayName(ref), avatar: null }, active: true } : null;
    },
  };
}

/** An item-type consumer that seats whoever it is given; `failNext` makes its next begin throw. */
function fakeConsumer() {
  const state = { failNext: false, begins: 0 };
  const consumer = {
    ...CONSUMER,
    targets: [{ action: 'open', kind: 'app', appId: CONSUMER.id }],
    describe: () => ({ participantRequirement: 'required', minParticipants: 1, maxParticipants: 12, selectorSupport: ['all', 'explicit'] }),
    prepareSetup: async () => ({
      schema: 'participant-prepared-setup/v1', consumer: { ...CONSUMER },
      setup: { schema: 'item-type-a-setup/v1', data: {} }, preview: { schema: 'item-type-a-preview/v1', data: {} },
      artifacts: [], confirmation: 'none',
    }),
    begin: async ({ snapshot }) => {
      state.begins += 1;
      if (state.failNext) {
        state.failNext = false;
        throw Object.assign(new Error('consumer unavailable'), { code: 'consumer_unavailable' });
      }
      return {
        schema: 'participant-launch-result/v1', kind: 'ready', launch_id: snapshot.launch_id,
        consumer: snapshot.consumer, snapshot_hash: snapshot.snapshot_hash,
        participant_context: snapshot.participant_context,
        output: { schema: 'item-type-a-result/v1', data: {} },
      };
    },
  };
  return { consumer, state };
}

/** The same meeting as a program (Phase 8 cutover: the series files are written from it). */
function programOf({ date, participants, anonymous = [], items, occurrences }) {
  const rows = {};
  for (const item of items) {
    rows[item.uid] = {
      title: item.title, item: { input: item.input, action: item.action }, rule: { kind: 'repeat' }, span: { from: date, until: null },
      ...(item.binding === null ? {} : { setup: {
        schema: 'agenda-activity-setup/v1', action: 'open',
        participants: item.binding?.participants ?? { mode: 'plan' }, consumer: item.binding?.consumer ?? { ...CONSUMER }, settings: {},
      } }),
    };
  }
  return {
    schema: 'agenda-program/v1', household_id: HOUSEHOLD, series_id: SERIES, revision: 1,
    people: participants.map((ref, index) => ({ id: entryIdOf(index), person: { kind: ref.slice(0, ref.indexOf(':')), id: ref.slice(ref.indexOf(':') + 1) } }))
      .concat(anonymous.map((slot) => ({ id: slot, name: displayName(`slot:${slot}`) }))),
    sections: [{ uid: 'section-a', rows: items.map((item) => item.uid) }],
    rows,
    occurrences,
  };
}

function writtenList({ date, participants, anonymous = [], items }) {
  const list = { sections: [{ uid: 'section-a', items: items.map(({ binding, ...item }) => item) }] };
  const settings = {};
  for (const item of items) {
    if (item.binding === null) continue;
    settings[item.uid] = {
      schema: 'agenda-activity-setup/v1', action: 'open',
      participants: item.binding?.participants ?? { mode: 'plan' },
      consumer: item.binding?.consumer ?? { ...CONSUMER }, settings: {},
    };
  }
  return {
    schema: 'agenda-plan/v2', household_id: HOUSEHOLD, series_id: SERIES, plan_id: OccurrenceId.of(SERIES, date).legacyPlanId(),
    meeting_on: date, revision: 1, status: 'open', written_from: { program_revision: 1, digest: 'sha256:rig' },
    title: 'Series A',
    participants: participants.map((ref, index) => {
      const [kind, id] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
      return { id: entryIdOf(index), person: { kind, id }, display: { name: displayName(ref), avatar: null } };
    }).concat(anonymous.map((slot) => ({ id: slot, anonymous: true, display: { name: displayName(`slot:${slot}`), avatar: null } }))),
    list, activity_settings: settings,
  };
}

/**
 * `items`: [{uid, title, input, action, binding?}] where `binding` is
 * `{participants, consumer}` overrides, or null for an item with no setup.
 * `occurrences`: the program's per-date changes (`{<date>: {held_on}}` moves a
 * meeting); `anonymous`: nameless seats' slot ids, after the named people; `now`: the clock (default the meeting date, 18:00 UTC). Which
 * meeting is current comes from the real `currentOccurrence` over both.
 */
export async function createMeetingNightRig({
  date = DEFAULT_DATE,
  participants = DEFAULT_PARTICIPANTS,
  items = [{ uid: 'row-a', title: 'Item A', input: `app:${CONSUMER.id}`, action: 'Open' }],
  logger = { info() {}, warn() {}, error() {}, debug() {} },
  occurrences = {},
  now = `${date}T18:00:00Z`,
  anonymous = [],
  known = participants,
  plainTarget = false,
  fromSeries = false,
} = {}) {
  const occurrence = OccurrenceId.of(SERIES, date);
  const dir = await createTempDir(path.join(tmpdir(), 'agenda-meeting-night-'));
  const folder = path.join(dir, 'agendas', 'series', SERIES);
  ensureDir(path.join(folder, 'plans'));
  const series = {
    schema: 'agenda-series/v2', household_id: HOUSEHOLD, series_id: SERIES, revision: 0, title: 'Series A',
    status: 'active', calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()], rollover: '03:00' },
  };
  writeFile(path.join(folder, 'series.yml'), yaml.dump(series));
  const clock = () => new Date(now);
  // `fromSeries`: the household is cut over (Phase 8): the program is synced into the series
  // files and the written list is written from them, as the job does.
  let writeFromSeries = null;
  if (fromSeries) {
    writeFile(path.join(dir, 'agendas', 'config.yml'), 'enabled: true\nmaterializer: series\n');
    const store = new YamlProgramStore({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
    await store.writeProgram({ householdId: HOUSEHOLD, seriesId: SERIES, document: programOf({ date, participants, anonymous, items, occurrences }) });
    const seriesModel = new YamlSeriesRepository({ pathForHousehold: () => dir });
    const dates = new YamlOccurrenceRepository({ pathForHousehold: () => dir });
    const sync = new SyncSeriesFromProgram({ store, series: seriesModel, occurrences: dates, logger });
    const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences: dates, materializer: () => 'series', logger });
    const writer = new OccurrenceWriter({
      store, directory: fakeDirectory(known), sequenceSource: { sequence: async () => ({ ids: [], title: 'None' }) }, clock, logger, seriesColumns,
    });
    await sync.execute({ householdId: HOUSEHOLD, seriesId: SERIES });
    writeFromSeries = async (...commands) => {
      if (commands.length) {
        const found = await dates.get({ householdId: HOUSEHOLD, occurrenceId: occurrence });
        for (const command of commands) found.apply(command);
        await dates.save({ householdId: HOUSEHOLD, occurrence: found, expectedVersion: found.version });
      }
      await writer.writeOpen({ householdId: HOUSEHOLD, seriesId: SERIES, now: clock() });
    };
    await writeFromSeries();
  } else {
    writeFile(path.join(folder, 'plans', `${occurrence.legacyPlanId()}.yml`), yaml.dump(writtenList({ date, participants, anonymous, items })));
  }
  const currentMeeting = async () => ({ series, current: currentOccurrence({ now: clock(), calendar: series.calendar, occurrences }), skipped: null });

  const pathForHousehold = () => dir;
  const repository = new YamlAgendaRepository({ pathForHousehold, listCodec: EmbeddedListCodec });
  // The occurrence's own date file: a ready launch marks it, as composition wires it.
  const occurrenceRepository = new YamlOccurrenceRepository({ pathForHousehold });
  const markLaunched = new MarkOccurrenceLaunched({ occurrences: occurrenceRepository, clock, logger, serialization: new SeriesSerialization() });
  const marking = [];
  // ItemLaunched (a plain row or a ready launch) marks the date, as composition wires it.
  const onLaunched = (input) => {
    const marked = markLaunched.execute(input);
    marking.push(marked);
    return marked;
  };
  // The launch context's runtime store, on the rig's own temp dir.
  const launchRoot = path.join(dir, 'launch-runtime');
  const launches = new RuntimeLaunchRepository({ root: launchRoot, logger });
  /** The launch records on disk, oldest attempt first (read the way the repository writes them). */
  const launchRecords = () => {
    let names;
    try { names = readDirectory(launchRoot); } catch { return []; }
    return names.filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readTextFromPath(path.join(launchRoot, name))))
      .sort((a, b) => a.reservedAt.localeCompare(b.reservedAt) || a.attempt - b.attempt);
  };
  const codec = new AgendaLaunchRefCodec({ actions: () => LAUNCH_ACTIONS });
  const directory = fakeDirectory(known);
  const target = { kind: 'app', appId: CONSUMER.id, participantConsumer: { ...CONSUMER } };
  // A plain target: an app no item type claims.
  const resolveTarget = async () => (plainTarget ? { kind: 'app', appId: 'plain-app' } : structuredClone(target));
  const { consumer, state } = fakeConsumer();
  const registry = new ItemTypeRegistry();
  registry.register({ consumer });
  const catalog = new ConsumerRegistryItemTypes({ registry });
  const authorize = async () => true;
  const launchSource = new ResolveLaunchSource({
    items: new WrittenListItems({ repository, programs: { currentMeeting }, occurrences: occurrenceRepository }),
    catalog, directory: new PeopleDirectoryParticipants({ directory }), resolveTarget, authorize, logger,
  });
  const provider = new AgendaParticipantContextProvider({
    repository, codec, directory, authorize, launchSource, onLaunched,
  });
  const projector = new AgendaMenuProjector({
    listProjector: new ListMenuProjector(), codec, resolveTarget, catalog, logger,
  });
  const service = new LaunchContext({
    registry, providers: [provider], resolveDirectTarget: async ({ target: value }) => value, logger, repository: launches, clock,
  });
  const viewer = { participant_id: 'parent-1', householdId: HOUSEHOLD };
  // The screen's source: the real content adapter over the real repository; the
  // program service is reduced to which meeting is current.
  const content = new AgendaContentAdapter({
    repository, projector, resolveHousehold: async () => HOUSEHOLD, clock, logger,
    programs: {
      store: { readSeries: async () => ({ document: series }), readHistory: async () => ({ held: {}, aliases: {} }) },
      // No keepCurrent: a screen read never writes (Phase 3).
      service: { currentMeeting },
    },
  });

  return {
    dir, repository, launches, provider, projector, service, codec, launchSource, consumerState: state, occurrenceRepository, content,
    /** `fromSeries` only: apply date commands to the date file, then rewrite the list from the series files. */
    seriesChange: (...commands) => writeFromSeries(...commands),
    /** Every occurrence a launch has marked so far, settled (ItemLaunched is not awaited by the launch). */
    launchesMarked: async () => { await new Promise((resolve) => setTimeout(resolve, 0)); return Promise.all(marking); },
    seriesId: SERIES,
    occurrence,
    occurrenceContentId: AgendaContentId.forOccurrence(occurrence).toString(),
    entryIdOf,
    async menu({ participantLaunchVersion = 1 } = {}) {
      const found = await repository.readPlanInSeries({ householdId: HOUSEHOLD, seriesId: SERIES, planId: occurrence.legacyPlanId() });
      return projector.project({ plan: found.document, viewer, participantLaunchVersion, label: 'Meeting' });
    },
    /** The TV's menu: the series' current list, as the screen asks for it. */
    screenMenu({ participantLaunchVersion = 1 } = {}) {
      return content.getList(AgendaContentId.forCurrent(SERIES).toString(), { viewer, participantLaunchVersion });
    },
    /** Any list address a screen may send (`<series>`, `agenda:<series>`, `<series>/plans/<id>`). */
    list(address, { participantLaunchVersion = 1 } = {}) {
      return content.getList(address, { viewer, participantLaunchVersion });
    },
    /**
     * Rewrites the written list as the program job does: the whole file replaced,
     * its revision bumped and its digest changed. `mutate(plan)` edits it first.
     */
    rewriteList(mutate = () => {}) {
      const file = path.join(folder, 'plans', `${occurrence.legacyPlanId()}.yml`);
      const plan = yaml.load(readTextFromPath(file));
      mutate(plan);
      plan.revision += 1;
      plan.written_from = { ...plan.written_from, digest: `sha256:rig-${plan.revision}` };
      writeFile(file, yaml.dump(plan));
      return plan;
    },
    /** The launch scopes written, as the legacy ledger named them: `runtime/<scope id>`. */
    ledgerScopes() {
      const scopes = launchRecords().map((record) => `runtime/${JSON.parse(record.scopeKey)[2]}`);
      return [...new Set(scopes)];
    },
    begin({ row, intent = 'open', requestId, action = 'open' }) {
      const ref = row.participantLaunches?.[action];
      if (!ref) throw new Error('row has no participant launch');
      return service.begin({ ref, action, requestId, intent, viewer });
    },
    /** What a screen asks before it begins (the host's first call). */
    inspect({ row, action = 'open' }) {
      return service.inspect({ ref: row.participantLaunches?.[action], action, viewer });
    },
    /**
     * Every launch id admitted in this rig's launch repository: reserved, started or completed.
     * A failed or expired attempt is kept (F1b) but was never admitted to run.
     */
    ledgerLaunchIds() {
      return launchRecords().filter((record) => !['failed', 'expired'].includes(record.state)).map((record) => record.id);
    },
    cleanup() { deleteDir(dir); },
  };
}
