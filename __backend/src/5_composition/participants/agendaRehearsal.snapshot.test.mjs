/**
 * The legacy files' retirement (Phase 10, PR 2), rehearsed on a read-only
 * snapshot of the live data tree. It composes the agenda with Party Games'
 * item types, so it lives with the composition (moved from the agenda tree,
 * 2026-12-16).
 *
 *   AGENDA_REHEARSAL_SNAPSHOT=<dir holding household/...> AGENDA_REHEARSAL_SERIES=<series id> \
 *   [AGENDA_REHEARSAL_TODAY=YYYY-MM-DD] [AGENDA_REHEARSAL_REPORT=<file.json>] [AGENDA_REHEARSAL_CAPTURE_ONLY=1] \
 *     npx vitest run --config tests/_infrastructure/config/vitest.config.mjs <this file>
 *
 * Skipped unless AGENDA_REHEARSAL_SNAPSHOT is set, so the gate never runs it.
 * The snapshot is copied to a temp dir first; the original is never touched.
 * The real agenda runtime is composed on the copy with the real people
 * directory and a consumer registry whose consumers come from the series'
 * item types (a fake begin answers ready). It boots the job as the server does
 * (housekeeping first) today at 18:00 household time, then at the next two
 * meetings' 18:00 and an hour after the second, and reads the TV's menu at
 * each meeting, the planner table and the held values. The capture (launch
 * tokens left out) is written to AGENDA_REHEARSAL_REPORT, so the same run on
 * the previous build (AGENDA_REHEARSAL_CAPTURE_ONLY=1, which only uses what
 * both builds have) can be compared with it.
 *
 * Unless capture-only, it then checks the retirement: every step done (the
 * deletes only once a meeting has closed on this build), a re-run a noop,
 * each archive byte-identical to its original, nothing left of the legacy
 * tree, and no agenda warning or error but `agenda.program.no_sequence_source`.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { cpSync, mkdtempSync, rmSync, readdirSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { EmbeddedListCodec } from '../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { ListMenuProjector } from '../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import { ParticipantConsumerRegistry } from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { PeopleDirectory } from '../../../../__capabilities/household-identity/server/public.mjs';
import { YamlNamedGuestStore } from '../../../../__capabilities/household-identity/server/adapters/index.mjs';
import { PARAMETER_SCHEMA_VERSION, settingsOf as partyGamesSettingsOf } from '../../../../__app_modules/games/party-games/portable/parameters.mjs';
import { createCapabilityItemTypes, createGameDataFiles } from '../../../../__app_modules/games/party-games/server/participants.mjs';
import { createAgendaRuntime } from '../../../../__app_modules/household/agenda/server/composition.mjs';
import { AgendaContentId } from '../../../../__app_modules/household/agenda/server/domain/ids.mjs';

const SNAPSHOT = process.env.AGENDA_REHEARSAL_SNAPSHOT;
const SERIES = process.env.AGENDA_REHEARSAL_SERIES;
const TODAY = process.env.AGENDA_REHEARSAL_TODAY ?? new Date().toISOString().slice(0, 10);
const REPORT = process.env.AGENDA_REHEARSAL_REPORT;
const CAPTURE_ONLY = process.env.AGENDA_REHEARSAL_CAPTURE_ONLY === '1';
const HOUR = 18;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ALLOWED_WARNINGS = new Set(['agenda.program.no_sequence_source']);
const RETIREMENT = [
  '2026-12-31-series-options', '2026-12-31-series-only-since', '2026-12-31-remove-written-lists', '2026-12-31-remove-program-files',
  '2026-12-31-remove-legacy-backups', '2026-12-31-remove-legacy-purged', '2026-12-31-remove-legacy-series-files', '2026-12-31-remove-legacy-series-folder',
];
const readYaml = (file) => yaml.load(readFileSync(file, 'utf8'));
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/** The UTC instant of `date` at `hour`:00 wall time in `timezone`. */
function wallClock(date, hour, timezone) {
  const guess = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(guess).map(({ type, value }) => [type, value]));
  const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess.getTime() - (shown - guess.getTime()));
}

/** Every file under `dir`, relative to it, with its bytes. */
function filesUnder(dir, rel = '') {
  const found = new Map();
  if (!existsSync(dir)) return found;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const key = rel ? `${rel}/${name}` : name;
    if (statSync(full).isDirectory()) for (const [k, v] of filesUnder(full, key)) found.set(k, v);
    else found.set(key, readFileSync(full));
  }
  return found;
}

/** A menu or table without its launch tokens. */
function withoutTokens(value) {
  return JSON.parse(JSON.stringify(value, (key, entry) => (key === 'ref' || key === 'participantLaunches' ? undefined : entry)));
}

/** A consumer that answers ready; the party games one writes its settings as the real one does. */
function fakeConsumer({ id, version }, appIds) {
  const writer = id === 'party-games' ? { schemaVersion: PARAMETER_SCHEMA_VERSION, settingsOf: partyGamesSettingsOf } : {};
  return {
    id, version, ...writer,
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

/** The app an `app:<id>[/<path>]` target names: `{appId, path}`, or null. */
function appOfTarget(target) {
  if (typeof target !== 'string' || !target.startsWith('app:')) return null;
  const text = target.slice(4);
  const slash = text.indexOf('/');
  return slash < 0 ? { appId: text, path: null } : { appId: text.slice(0, slash), path: text.slice(slash + 1) };
}

describe.skipIf(!SNAPSHOT)('legacy-file retirement rehearsal on a snapshot', () => {
  let dir;
  let household;
  let agendas;
  let householdId;
  let timezone;
  let day;
  let consumers;
  let original;
  const lines = [];
  const capture = {};

  beforeAll(() => {
    if (!SERIES) throw new Error('AGENDA_REHEARSAL_SERIES is required with AGENDA_REHEARSAL_SNAPSHOT');
    dir = mkdtempSync(path.join(tmpdir(), 'agenda-rehearsal-'));
    cpSync(path.join(SNAPSHOT, 'household'), path.join(dir, 'household'), { recursive: true });
    household = path.join(dir, 'household');
    agendas = path.join(household, 'agendas');
    const series = readYaml(path.join(agendas, `${SERIES}.yml`));
    const legacySeries = path.join(agendas, 'series', SERIES, 'series.yml');
    householdId = (existsSync(legacySeries) ? readYaml(legacySeries)?.household_id : null) ?? 'default';
    timezone = series.recurrence.timezone;
    day = series.recurrence.rules[0].day;
    // The consumers the series' item types name, at the version the program bound (1 when it bound none).
    const program = existsSync(path.join(agendas, 'series', SERIES, 'program.yml')) ? readYaml(path.join(agendas, 'series', SERIES, 'program.yml')) : null;
    const versions = new Map(Object.values(program?.rows ?? {}).map((row) => row.setup?.consumer).filter(Boolean).map((c) => [c.id, c.version]));
    consumers = new Map();
    for (const item of series.items ?? []) {
      const app = appOfTarget(item.target);
      if (!item.itemType || !app) continue;
      const entry = consumers.get(item.itemType) ?? { id: item.itemType, version: versions.get(item.itemType) ?? 1, appIds: new Set() };
      entry.appIds.add(app.appId);
      consumers.set(item.itemType, entry);
    }
    original = new Map([...filesUnder(path.join(agendas, 'series'), 'series'), ...filesUnder(path.join(agendas, '_backups'), '_backups'), ...filesUnder(path.join(agendas, '_purged'), '_purged')]);
  });
  afterAll(() => dir && rmSync(dir, { recursive: true, force: true }));

  function boot(at) {
    const householdFile = path.join(household, 'household.yml');
    const users = existsSync(householdFile) ? (readYaml(householdFile)?.users ?? []) : [];
    const peopleDirectory = new PeopleDirectory({
      householdDirectory: { userIds: () => users, userProfile: () => null },
      guestStore: new YamlNamedGuestStore({ pathForHousehold: () => path.join(household, 'identity', 'named-guests.yml') }),
    });
    const registry = new ParticipantConsumerRegistry();
    const bound = new Map();
    for (const consumer of consumers.values()) {
      registry.register({ consumer: fakeConsumer(consumer, consumer.appIds) });
      for (const appId of consumer.appIds) bound.set(appId, { id: consumer.id, version: consumer.version });
    }
    const resolveTarget = async ({ item }) => {
      const value = typeof item.open === 'string' ? item.open : item.input?.startsWith?.('app:') ? item.input.slice(4) : null;
      if (!value) return { kind: 'content', source: 'rehearsal', capabilities: {} };
      const [appId, ...rest] = value.split('/');
      const target = { kind: 'app', appId, ...(rest.length ? { definitionId: rest.join('/') } : {}) };
      if (bound.has(appId)) target.participantConsumer = { ...bound.get(appId) };
      return target;
    };
    // The harness keeps launches in memory (no launch repository): its warning is the harness's, not the build's.
    const record = (level) => (event, data) => { if (event !== 'agenda.launch.runtime_dir_unavailable') lines.push({ level, event, data, at: at.toISOString() }); };
    const logger = { info() {}, debug() {}, warn: record('warn'), error: record('error') };
    const configService = {
      getDefaultHouseholdId: () => householdId,
      getHouseholdPath: (relative = '') => path.join(household, relative),
      getHouseholdAppConfigPath: () => path.join(household, 'agendas', 'config.yml'),
      getHouseholdTimezone: () => timezone,
      getHouseholdAppConfig: () => ({ enabled: true, program_jobs: true }),
    };
    // Ticks and wakes never fire: each boot's own pass is the rehearsal.
    const scheduler = { every: () => () => {}, after: () => () => {} };
    return createAgendaRuntime({
      configService, peopleDirectory, listCodec: EmbeddedListCodec, listProjector: new ListMenuProjector(),
      consumerRegistry: registry, gaming: { resolveTarget, resolveItemImage: async () => null }, logger, clock: () => at,
      programJobs: true, scheduler,
      // The housekeeping ports the composition root supplies (a step already done live never asks).
      housekeepingItemTypes: createCapabilityItemTypes(),
      housekeepingFiles: createGameDataFiles(),
    });
  }

  const ids = () => ({ householdId, seriesId: SERIES });
  const viewer = () => ({ participant_id: 'rehearsal-host', householdId, role: 'host' });
  /** The next two meeting dates on or after today (the series' first rule). */
  const meetings = () => {
    const first = Array.from({ length: 7 }, (_, n) => addDays(TODAY, n)).find((date) => DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] === day);
    return [first, addDays(first, 7)];
  };

  it('captures the planner table, the held values and the TV menu at the next two meetings', async () => {
    const today = boot(wallClock(TODAY, HOUR, timezone));
    await today.program.jobs?.booted;
    capture.table = withoutTokens(await today.program.service.table(ids()));
    capture.held = withoutTokens(await today.program.service.heldValues(ids()));
    capture.menus = {};
    for (const date of meetings()) {
      const runtime = boot(wallClock(date, HOUR, timezone));
      await runtime.program.jobs?.booted;
      capture.menus[date] = withoutTokens(await runtime.contentAdapter.getList(AgendaContentId.forCurrent(SERIES).toString(), { viewer: viewer(), participantLaunchVersion: 1 }));
      expect(capture.menus[date].items.length, `the menu of ${date}`).toBeGreaterThan(0);
    }
    if (REPORT) writeFileSync(REPORT, JSON.stringify(capture, null, 1));
  });

  it.skipIf(CAPTURE_ONLY)('retires the legacy files: every step done, a re-run a noop, archives byte-identical, nothing left, no warnings', async () => {
    // An hour after the second meeting: the first has closed on this build (the deletes waited for it).
    const [, second] = meetings();
    const after = wallClock(addDays(second, 1), 6, timezone);
    await boot(after).program.jobs?.booted;
    await boot(new Date(after.getTime() + 3600000)).program.jobs?.booted;
    const ledger = readYaml(path.join(agendas, '_housekeeping.yml'));
    for (const id of RETIREMENT) expect(ledger.steps[id]?.outcome, id).toMatch(/^(done|noop)$/);
    expect(Object.keys(ledger.pending ?? {}).filter((id) => RETIREMENT.includes(id))).toEqual([]);
    // Nothing of the legacy tree is left (a purge of the new shape may stay under _purged/).
    expect(existsSync(path.join(agendas, 'series'))).toBe(false);
    expect(existsSync(path.join(agendas, '_backups'))).toBe(false);
    const purged = existsSync(path.join(agendas, '_purged')) ? readdirSync(path.join(agendas, '_purged')) : [];
    expect(purged.filter((name) => ['series.yml', 'program.yml'].some((file) => existsSync(path.join(agendas, '_purged', name, file))))).toEqual([]);
    // Every original is archived byte for byte, under the step that deleted it.
    const archived = new Map();
    for (const id of RETIREMENT) for (const [rel, bytes] of filesUnder(path.join(agendas, '_archive', id))) if (!archived.has(rel)) archived.set(rel, bytes);
    const mismatched = [...original].filter(([rel, bytes]) => !archived.get(rel)?.equals(bytes)).map(([rel]) => rel);
    expect(mismatched).toEqual([]);
    // A re-run on a fresh ledger finds nothing to do.
    const before = readFileSync(path.join(agendas, `${SERIES}.yml`));
    const kept = readYaml(path.join(agendas, '_housekeeping.yml'));
    for (const id of RETIREMENT) delete kept.steps[id];
    writeFileSync(path.join(agendas, '_housekeeping.yml'), yaml.dump(kept));
    await boot(new Date(after.getTime() + 7200000)).program.jobs?.booted;
    const again = readYaml(path.join(agendas, '_housekeeping.yml'));
    for (const id of RETIREMENT.filter((step) => step !== '2026-12-31-series-only-since')) expect(again.steps[id]?.outcome, id).toBe('noop');
    expect(readFileSync(path.join(agendas, `${SERIES}.yml`)).equals(before)).toBe(true);
    const warnings = lines.filter((line) => line.event.startsWith('agenda.') && !ALLOWED_WARNINGS.has(line.event));
    if (REPORT) writeFileSync(`${REPORT}.retire.json`, JSON.stringify({ ledger: ledger.steps, warnings, archivedFiles: archived.size, originals: original.size }, null, 1));
    expect(warnings).toEqual([]);
  });
});
