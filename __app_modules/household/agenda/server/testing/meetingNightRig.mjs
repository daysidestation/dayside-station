/**
 * Meeting-night rig: one meeting of a series on a temp household (its series
 * file, and its list computed on read), launched the way the installed server
 * launches it. The lists, the launch repository (the launch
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
import { ListMenuProjector } from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import {
  LAUNCH_ACTIONS, ItemTypeRegistry, LaunchContext,
} from '../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { RuntimeLaunchRepository } from '../../../../../__capabilities/content-catalog/server/adapters/persistence/RuntimeLaunchRepository.mjs';
import { EmbeddedListCodec } from '../../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { AgendaLaunchRefCodec } from '../adapters/AgendaLaunchRefCodec.mjs';
import { AgendaParticipantContextProvider } from '../application/AgendaParticipantContextProvider.mjs';
import { AgendaMenuProjector } from '../application/AgendaMenuProjector.mjs';
import { ResolveLaunchSource } from '../application/usecases/ResolveLaunchSource.mjs';
import { WrittenListItems } from '../application/launchEntries.mjs';
import { ConsumerRegistryItemTypes } from '../adapters/itemTypes/ConsumerRegistryItemTypes.mjs';
import { PeopleDirectoryParticipants } from '../adapters/launchSource/PeopleDirectoryParticipants.mjs';
import { WEEKDAYS } from '../../portable/occurrences.mjs';
import { AgendaContentAdapter } from '../adapters/AgendaContentAdapter.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { MarkOccurrenceLaunched } from '../application/usecases/MarkOccurrenceLaunched.mjs';
import { SeriesSerialization } from '../application/SeriesSerialization.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { SeriesColumns } from '../application/usecases/SeriesColumns.mjs';
import { SeriesProgramView } from '../application/SeriesProgramView.mjs';
import { HeldStateReader } from '../application/heldState.mjs';
import { OccurrenceLists } from '../application/OccurrenceLists.mjs';
import { WrittenListProvenance } from '../adapters/writtenList/WrittenListProvenance.mjs';
import { AgendaProgramService } from '../application/AgendaProgramService.mjs';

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

/** The id a person's entry carries in a meeting's list: `<kind>-<id>`. */
const entryIdOfRef = (ref) => ref.replace(':', '-');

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

/** The meeting's series file: each item by its uid, on every date from the meeting on, the people always here. */
function seriesOf({ date, participants, items }) {
  const entries = new Map(participants.map((ref) => [entryIdOfRef(ref), ref]));
  return {
    schema: 'agenda-series/v3', version: 1, id: SERIES, title: 'Series A', status: 'active',
    recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] }] },
    sections: [{ id: 'section-a', title: '', items: items.map((item) => item.uid) }],
    items: items.map((item) => {
      const only = item.binding?.participants?.mode === 'explicit' ? item.binding.participants.ids.map((id) => entries.get(id)).filter(Boolean) : null;
      return {
        id: item.uid, title: item.title, target: item.input, action: item.action, availability: { span: { from: date } },
        ...(item.binding === null ? {} : { itemType: item.binding?.consumer?.id ?? CONSUMER.id, ...(only ? { audience: { only } } : {}) }),
      };
    }),
    standing: participants,
  };
}

/**
 * `items`: [{uid, title, input, action, binding?}] where `binding` is
 * `{participants, consumer}` overrides, or null for an item with no setup.
 * `occurrences`: per-date changes (`{<date>: {held_on}}` moves a meeting, written
 * as the date's file); `now`: the clock (default the meeting date, 18:00 UTC).
 * Which meeting is current comes from the real program service. A binding's
 * explicit participants name entry ids (`entryIdOf(index)`).
 */
export async function createMeetingNightRig({
  date = DEFAULT_DATE,
  participants = DEFAULT_PARTICIPANTS,
  items = [{ uid: 'row-a', title: 'Item A', input: `app:${CONSUMER.id}`, action: 'Open' }],
  logger = { info() {}, warn() {}, error() {}, debug() {} },
  occurrences = {},
  now = `${date}T18:00:00Z`,
  known = participants,
  plainTarget = false,
} = {}) {
  const occurrence = OccurrenceId.of(SERIES, date);
  const dir = await createTempDir(path.join(tmpdir(), 'agenda-meeting-night-'));
  const agendas = path.join(dir, 'agendas');
  ensureDir(agendas);
  writeFile(path.join(agendas, `${SERIES}.yml`), yaml.dump(seriesOf({ date, participants, items })));
  for (const [day, change] of Object.entries(occurrences)) {
    const id = OccurrenceId.of(SERIES, day);
    ensureDir(path.join(agendas, SERIES));
    writeFile(path.join(agendas, SERIES, `${id.fileStem()}.yml`), yaml.dump({
      schema: 'agenda-occurrence/v1', version: 1, id: id.toString(), origin: 'recurring', status: 'planned', ...(change?.held_on ? { movedTo: change.held_on } : {}),
    }));
  }
  const clock = () => new Date(now);
  const agendasDir = () => path.join(dir, 'agendas');
  // The occurrence's own date file: a ready launch marks it, as composition wires it.
  const occurrenceRepository = new YamlOccurrenceRepository({ agendasDir });
  // One serialization per series, shared by the launch marking and the planner's edits, as composition wires it.
  const serialization = new SeriesSerialization();
  const markLaunched = new MarkOccurrenceLaunched({ occurrences: occurrenceRepository, clock, logger, serialization });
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
  // The lists, computed on read from the series files, as composition wires them.
  const seriesModel = new YamlSeriesRepository({ agendasDir });
  const store = new SeriesProgramView({
    series: seriesModel, occurrences: occurrenceRepository, logger,
    parametersOf: (input) => catalog.legacyParameters(input), settingsOf: (input) => catalog.legacySettings(input), consumerOf: (itemType) => catalog.consumerOf(itemType),
  });
  const heldState = new HeldStateReader({ repository: occurrenceRepository, logger });
  const repository = new OccurrenceLists({
    store, directory, sequenceSource: { sequence: async () => ({ ids: [], title: 'None' }) }, occurrences: occurrenceRepository,
    seriesColumns: new SeriesColumns({ series: seriesModel, occurrences: occurrenceRepository, logger }), heldState, provenance: new WrittenListProvenance(), listCodec: EmbeddedListCodec, clock, logger,
  });
  const programService = new AgendaProgramService({ store, lists: repository, heldState, clock, logger });
  const currentMeeting = (ids) => programService.currentMeeting(ids);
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
    lists: repository, projector, resolveHousehold: async () => HOUSEHOLD, clock, logger,
    programs: { store, service: programService },
  });

  return {
    dir, repository, launches, provider, projector, service, codec, launchSource, consumerState: state, occurrenceRepository, content,
    /** Apply date commands to the meeting's date file; the list shows them on its next read. */
    async seriesChange(...commands) {
      const found = await occurrenceRepository.get({ householdId: HOUSEHOLD, occurrenceId: occurrence });
      for (const command of commands) found.apply(command);
      await occurrenceRepository.save({ householdId: HOUSEHOLD, occurrence: found, expectedVersion: found.version });
    },
    /** Every occurrence a launch has marked so far, settled (ItemLaunched is not awaited by the launch). */
    launchesMarked: async () => { await new Promise((resolve) => setTimeout(resolve, 0)); return Promise.all(marking); },
    seriesId: SERIES,
    occurrence,
    occurrenceContentId: AgendaContentId.forOccurrence(occurrence).toString(),
    /** The entry id the `index`th participant carries in the list. */
    entryIdOf: (index) => entryIdOfRef(participants[index]),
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
    /** Holds the series' serialization (as a planner edit does) while `fn` runs. */
    holdSeriesLane(fn) {
      return serialization.run({ householdId: HOUSEHOLD, seriesId: SERIES }, fn);
    },
    /**
     * Changes the series file (`mutate(plain)` edits it), as a planner edit
     * between a menu and a tap does: the list is computed again on its next read.
     */
    changeSeries(mutate) {
      const file = path.join(agendas, `${SERIES}.yml`);
      const plain = yaml.load(readTextFromPath(file));
      mutate(plain);
      plain.version += 1;
      writeFile(file, yaml.dump(plain));
      return plain;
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
