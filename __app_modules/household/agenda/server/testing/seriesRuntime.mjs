/**
 * Test wiring for the series model's reads (Phase 10), the way composition
 * wires them: the program view, the held state, the computed lists and the
 * program service over a temp household's series files. Seed a household with
 * `writeSeriesFile` (an `agenda-series/v3` plain object) and
 * `writeOccurrenceFile` (an `agenda-occurrence/v1` plain object).
 */
import path from 'node:path';
import yaml from 'js-yaml';
import { ensureDir, writeFile } from '#system/utils/FileIO.mjs';
import { EmbeddedListCodec } from '../../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { SeriesColumns } from '../application/usecases/SeriesColumns.mjs';
import { SeriesProgramView } from '../application/SeriesProgramView.mjs';
import { HeldStateReader } from '../application/heldState.mjs';
import { OccurrenceLists } from '../application/OccurrenceLists.mjs';
import { WrittenListProvenance } from '../adapters/writtenList/WrittenListProvenance.mjs';
import { AgendaProgramService } from '../application/AgendaProgramService.mjs';
import { OccurrenceId } from '../domain/ids.mjs';
import { WEEKDAYS } from '../../portable/occurrences.mjs';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/** Writes `agendas/<id>.yml`. */
export function writeSeriesFile(dir, plain) {
  ensureDir(path.join(dir, 'agendas'));
  writeFile(path.join(dir, 'agendas', `${plain.id}.yml`), yaml.dump(plain));
}

/** Writes a date file `agendas/<series>/<yyyymmdd>[-n].yml`; `plain.id` is the occurrence id (`<series>/<date>`). */
export function writeOccurrenceFile(dir, plain) {
  const id = OccurrenceId.parse(plain.id);
  ensureDir(path.join(dir, 'agendas', id.seriesId));
  writeFile(path.join(dir, 'agendas', id.seriesId, `${id.fileStem()}.yml`), yaml.dump(plain));
}

/** A weekly series' plain v3 document (meeting on `day`, the first weekday by default); `overrides` replace whole fields. */
export function seriesPlain({ id = 'series-a', day = WEEKDAYS[0], timezone = 'UTC', ...overrides } = {}) {
  return {
    schema: 'agenda-series/v3', version: 1, id, title: 'Series A', status: 'active',
    recurrence: { timezone, rolloverTime: '03:00', rules: [{ frequency: 'weekly', day }] },
    sections: [{ id: 'main', title: '', items: [] }],
    items: [],
    standing: [],
    ...overrides,
  };
}

/** A people directory that knows `refs` (`user:<id>` / `guest:<id>`), each shown by its id. */
export function fakeDirectory(refs = []) {
  const known = new Set(refs);
  return {
    async resolve({ person }) {
      const ref = `${person.kind}:${person.id}`;
      return known.has(ref) ? { display: { name: person.id, avatar: null }, active: true } : null;
    },
  };
}

/**
 * The series reads over `dir`: `{store, lists, heldState, service, seriesModel, occurrences, seriesColumns}`.
 * `catalog` (optional) answers `legacyParameters`, `legacySettings` and `consumerOf` as the item type catalog does.
 */
export function createSeriesRuntime({
  dir, clock = () => new Date(), logger = quiet, directory = fakeDirectory(),
  sequenceSource = { sequence: async () => ({ ids: [], title: 'None' }) }, catalog = null, listCodec = EmbeddedListCodec, playability = null,
}) {
  const agendasDir = () => path.join(dir, 'agendas');
  const seriesModel = new YamlSeriesRepository({ agendasDir });
  const occurrences = new YamlOccurrenceRepository({ agendasDir });
  const store = new SeriesProgramView({
    series: seriesModel, occurrences, logger,
    ...(catalog ? {
      parametersOf: (input) => catalog.legacyParameters(input),
      settingsOf: (input) => catalog.legacySettings(input),
      consumerOf: (itemType) => catalog.consumerOf(itemType),
    } : {}),
  });
  const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences, logger });
  const heldState = new HeldStateReader({ repository: occurrences, logger });
  const lists = new OccurrenceLists({ store, directory, sequenceSource, occurrences, seriesColumns, heldState, provenance: new WrittenListProvenance(), listCodec, clock, logger });
  const service = new AgendaProgramService({ store, lists, heldState, clock, logger, ...(playability ? { playability } : {}) });
  return { store, lists, heldState, service, seriesModel, occurrences, seriesColumns };
}

/* ---------- appended: the series commands and the closing job over the same files ---------- */
// (ESM hoists these imports; kept here so the file's head is untouched.)
import { SeriesSerialization } from '../application/SeriesSerialization.mjs';
import { YamlJournal } from '../adapters/yaml/YamlJournal.mjs';
import { ApplyCommands } from '../application/usecases/ApplyCommands.mjs';
import { Undo } from '../application/usecases/Undo.mjs';
import { CloseDueOccurrences } from '../application/usecases/CloseDueOccurrences.mjs';
import { WrittenListSchedule } from '../adapters/writtenList/WrittenListSchedule.mjs';
import { WrittenListContents, WrittenListPresentation } from '../adapters/writtenList/WrittenListContents.mjs';

/**
 * A date closed held, as `agenda-occurrence/v1` plain: `values` is item id →
 * the value it played (null: it showed and played nothing). Each played item
 * leaves its value as its cursor unless `cursors` names another (H9).
 */
export function heldOccurrencePlain({ seriesId = 'series-a', date, sequence = 0, origin = 'recurring', values = {}, cursors = {}, closedAt = null, closedOn = null, version = 1 }) {
  const id = OccurrenceId.of(seriesId, date, sequence).toString();
  const on = closedOn ?? addOneDay(date);
  const at = closedAt ?? `${on}T03:00:00.000Z`;
  const items = Object.entries(values).map(([itemId, value]) => ({ itemId, title: itemId, ...(value === null ? {} : { value }) }));
  const played = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)
    .map(([itemId, value]) => [itemId, { value, cursor: Object.hasOwn(cursors, itemId) ? cursors[itemId] : value }]));
  return {
    schema: 'agenda-occurrence/v1', version, id, origin, ...(origin === 'extra' ? { basis: 'template' } : {}), status: 'held',
    launchedAt: `${date}T19:00:00.000Z`,
    closed: { at, on },
    held: { heldAt: at, heldOn: on, heldLate: false, items, participants: [], played },
  };
}

function addOneDay(date) {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/**
 * The series commands and the closing job over `dir`, wired as composition
 * wires them, on a runtime from `createSeriesRuntime`: `{apply, undo, closing,
 * serialization, launched(householdId, occurrenceId, at)}`. Launches are
 * recorded by `launched`, which marks the date as ItemLaunched does; `people`
 * are the refs the closing directory names.
 */
export function createSeriesCommands({ dir, runtime, clock = () => new Date(), logger = quiet, people = [] }) {
  const agendasDir = () => path.join(dir, 'agendas');
  const serialization = new SeriesSerialization();
  const journal = new YamlJournal({ agendasDir, householdId: 'home', clock, logger });
  const apply = new ApplyCommands({
    series: runtime.seriesModel, occurrences: runtime.occurrences, journal, clock, serialization, logger,
    beforeCommit: (input) => runtime.store.checkPending(input),
  });
  const undo = new Undo({ series: runtime.seriesModel, occurrences: runtime.occurrences, journal, serialization, applyCommands: apply });
  const closing = new CloseDueOccurrences({
    schedule: new WrittenListSchedule({ store: runtime.store }), occurrences: runtime.occurrences, launchActivity: { isBeingLaunched: async () => false },
    contents: new WrittenListContents({ lists: runtime.lists, logger }), presentation: new WrittenListPresentation(),
    directory: { display: async ({ refs }) => new Map(refs.filter((ref) => people.includes(ref)).map((ref) => [ref, { name: ref, avatar: null }])) },
    clock, logger, serialization,
  });
  async function launched(householdId, occurrenceId, at) {
    const found = await runtime.occurrences.get({ householdId, occurrenceId: OccurrenceId.parse(occurrenceId) });
    found.markLaunched(new Date(at));
    await runtime.occurrences.save({ householdId, occurrence: found, expectedVersion: found.version });
  }
  return { apply, undo, closing, serialization, journal, launched };
}
