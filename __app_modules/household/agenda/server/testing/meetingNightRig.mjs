/**
 * Meeting-night rig: one written list on a temp household, launched the way the
 * installed server launches it. The repository, launch ledger, ref codec,
 * context provider, menu projector, list projector, launch service and consumer
 * registry are the real ones; only the people directory, the target resolver and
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
  ParticipantConsumerRegistry, ParticipantLaunchService,
} from '../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { YamlAgendaRepository } from '../adapters/YamlAgendaRepository.mjs';
import { YamlAgendaLaunchLedger } from '../adapters/YamlAgendaLaunchLedger.mjs';
import { AgendaLaunchRefCodec } from '../adapters/AgendaLaunchRefCodec.mjs';
import { AgendaParticipantContextProvider } from '../application/AgendaParticipantContextProvider.mjs';
import { AgendaMenuProjector } from '../application/AgendaMenuProjector.mjs';
import { WEEKDAYS } from '../../portable/occurrences.mjs';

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

function writtenList({ date, participants, items }) {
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
    schema: 'agenda-plan/v2', household_id: HOUSEHOLD, series_id: SERIES, plan_id: `occ-${date}`,
    meeting_on: date, revision: 1, status: 'open', written_from: { program_revision: 1, digest: 'sha256:rig' },
    title: 'Series A',
    participants: participants.map((ref, index) => {
      const [kind, id] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
      return { id: entryIdOf(index), person: { kind, id }, display: { name: displayName(ref), avatar: null } };
    }),
    list, activity_settings: settings,
  };
}

/**
 * `items`: [{uid, title, input, action, binding?}] where `binding` is
 * `{participants, consumer}` overrides, or null for an item with no setup.
 */
export async function createMeetingNightRig({
  date = DEFAULT_DATE,
  participants = DEFAULT_PARTICIPANTS,
  items = [{ uid: 'row-a', title: 'Item A', input: `app:${CONSUMER.id}`, action: 'Open' }],
  logger = { info() {}, warn() {}, error() {}, debug() {} },
} = {}) {
  const dir = await createTempDir(path.join(tmpdir(), 'agenda-meeting-night-'));
  const folder = path.join(dir, 'agendas', 'series', SERIES);
  ensureDir(path.join(folder, 'plans'));
  writeFile(path.join(folder, 'series.yml'), yaml.dump({
    schema: 'agenda-series/v2', household_id: HOUSEHOLD, series_id: SERIES, revision: 0, title: 'Series A',
    status: 'active', calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()], rollover: '03:00' },
  }));
  writeFile(path.join(folder, 'plans', `occ-${date}.yml`), yaml.dump(writtenList({ date, participants, items })));

  const pathForHousehold = () => dir;
  const repository = new YamlAgendaRepository({ pathForHousehold, listCodec: EmbeddedListCodec });
  const ledger = new YamlAgendaLaunchLedger({ repository, pathForHousehold });
  const codec = new AgendaLaunchRefCodec();
  const directory = fakeDirectory(participants);
  const target = { kind: 'app', appId: CONSUMER.id, participantConsumer: { ...CONSUMER } };
  const resolveTarget = async () => structuredClone(target);
  const { consumer, state } = fakeConsumer();
  const registry = new ParticipantConsumerRegistry();
  registry.register({ consumer });
  const provider = new AgendaParticipantContextProvider({
    repository, store: ledger, codec, clock: () => new Date(`${date}T18:00:00Z`), directory,
    authorize: async () => true, resolveTarget,
    programs: { currentMeeting: async () => ({ current: { date } }) },
  });
  const projector = new AgendaMenuProjector({
    listProjector: new ListMenuProjector(), codec, resolveTarget, registry, directory, logger,
  });
  const service = new ParticipantLaunchService({
    registry, providers: [provider], resolveDirectTarget: async ({ target: value }) => value, logger,
  });
  const viewer = { participant_id: 'parent-1', householdId: HOUSEHOLD };

  return {
    dir, repository, ledger, provider, projector, service, codec, consumerState: state,
    seriesId: SERIES,
    occurrenceContentId: `agenda:${SERIES}/plans/occ-${date}`,
    entryIdOf,
    async menu({ participantLaunchVersion = 1 } = {}) {
      const found = await repository.readPlanInSeries({ householdId: HOUSEHOLD, seriesId: SERIES, planId: `occ-${date}` });
      return projector.project({ plan: found.document, viewer, participantLaunchVersion, label: 'Meeting' });
    },
    begin({ row, intent = 'open', requestId }) {
      const ref = row.participantLaunches?.open;
      if (!ref) throw new Error('row has no participant launch');
      return service.begin({ ref, action: 'open', requestId, intent, viewer });
    },
    /** Every launch id admitted in this rig's ledgers. */
    ledgerLaunchIds() {
      const root = path.join(dir, 'agendas', 'runtime');
      let scopes;
      try { scopes = readDirectory(root); } catch { return []; }
      return scopes.flatMap((scope) => readDirectory(path.join(root, scope))
        .flatMap((file) => Object.keys(yaml.load(readTextFromPath(path.join(root, scope, file))).launches)));
    },
    cleanup() { deleteDir(dir); },
  };
}
