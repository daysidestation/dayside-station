/**
 * Test rig for housekeeping steps that rewrite programs and written lists: a
 * temp household, the real YamlProgramStore, and a runner for one step. Seeds
 * go through the store's own writes, so program.digest and the lists' content
 * digests start out as the planner would leave them.
 */
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createTempDir, deleteDir, deleteFile, ensureDir, fileExists, dirExists, readTextFromPath, writeFile,
} from '#system/utils/FileIO.mjs';
import { YamlAgendaHousekeeping } from './YamlAgendaHousekeeping.mjs';
import { YamlProgramStore } from '../YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../AgendaWriteLanes.mjs';
import { writtenPlanId } from '../../testing/writtenListIds.mjs';

export const RIG_HOUSEHOLD = 'household-a';

/** `listDigest` is the list writer's content digest; the test passes it in (an adapter does not import the writer). */
export async function programStepRig(step, { itemTypes = null, people = null, listDigest } = {}) {
  if (typeof listDigest !== 'function') throw new Error('programStepRig needs listDigest');
  const home = await createTempDir(path.join(tmpdir(), 'agenda-program-step-'));
  const root = path.join(home, 'agendas');
  ensureDir(root);
  const store = new YamlProgramStore({ pathForHousehold: () => home, lanes: new AgendaWriteLanes() });
  const logs = [];
  const logger = {
    info: (event, data) => logs.push({ level: 'info', event, data }),
    warn: (event, data) => logs.push({ level: 'warn', event, data }),
    error: (event, data) => logs.push({ level: 'error', event, data }),
  };
  const ids = (seriesId) => ({ householdId: RIG_HOUSEHOLD, seriesId });
  return {
    home,
    root,
    store,
    logs,
    ids,
    async seedProgram(program) {
      await store.writeProgram({ ...ids(program.series_id), document: program });
    },
    async seedList(plan) {
      const written = { ...plan, written_from: { ...plan.written_from, digest: '' } };
      written.written_from.digest = listDigest(written);
      await store.writeOccurrence({ ...ids(plan.series_id), plan: written });
    },
    /** A file relative to the household folder. */
    write(rel, text) { ensureDir(path.dirname(path.join(home, rel))); writeFile(path.join(home, rel), text); },
    read: (rel) => readTextFromPath(path.join(home, rel)),
    exists: (rel) => fileExists(path.join(home, rel)) || dirExists(path.join(home, rel)),
    /** Runs the step on a fresh runner (no ledger skip), as a re-run after a crash would. */
    async run() {
      deleteFile(path.join(root, '_housekeeping.yml'));
      const runner = new YamlAgendaHousekeeping({
        pathForHousehold: () => home, steps: [step], logger, programStore: store, itemTypes, people, listDigest,
      });
      const { ran } = await runner.runPending({ householdId: RIG_HOUSEHOLD });
      return ran[0];
    },
    cleanup() { deleteDir(home); },
  };
}

/* ---------- fixtures: one series, one item type, roles only ---------- */

export const SERIES = 'series-a';
export const DATE = '2030-01-06';
export const HELD_DATE = '2029-12-30';
export const ITEM_TYPE = Object.freeze({ id: 'item-type-a', version: 1 });
const INPUT_PREFIX = `app:${ITEM_TYPE.id}/`;

/** A row whose setup chooses `ids` and carries per-person `values` keyed by entry id. */
export function settingsRow({ definitionId = 'game-a', ids, values = {} } = {}) {
  return {
    title: 'Game',
    item: { input: `${INPUT_PREFIX}${definitionId}`, action: 'Open' },
    rule: { kind: 'repeat' },
    span: { from: '2029-12-01', until: null },
    setup: {
      schema: 'agenda-activity-setup/v1',
      action: 'open',
      participants: ids ? { mode: 'explicit', ids } : { mode: 'plan' },
      consumer: { ...ITEM_TYPE },
      settings: { per_person: values },
    },
  };
}

export function programFixture({ people, rows }) {
  return {
    schema: 'agenda-program/v1',
    household_id: RIG_HOUSEHOLD,
    series_id: SERIES,
    revision: 3,
    people,
    sections: [{ uid: 'main', rows: Object.keys(rows) }],
    rows,
    occurrences: {},
  };
}

/** A written list for `date` with `participants` and one item per row of `rows`. */
export function listFixture({ date = DATE, status = 'open', participants, rows }) {
  const items = Object.entries(rows).map(([uid, row]) => ({ uid, title: row.title, ...row.item, active: true }));
  const settings = Object.fromEntries(Object.entries(rows).filter(([, row]) => row.setup).map(([uid, row]) => [uid, structuredClone(row.setup)]));
  return {
    schema: 'agenda-plan/v2',
    plan_id: writtenPlanId(date, SERIES),
    series_id: SERIES,
    household_id: RIG_HOUSEHOLD,
    meeting_on: date,
    revision: 2,
    status,
    written_from: { program_revision: 3, digest: '' },
    title: 'Series A',
    participants,
    list: { title: 'Series A', sections: [{ uid: 'main', items }] },
    activity_settings: settings,
  };
}

/** A written-list participant for a program entry. */
export const participantOf = (entry) => (entry.person
  ? { id: entry.id, person: { ...entry.person }, display: { name: entry.person.id, avatar: null } }
  : { id: entry.id, anonymous: true, display: { name: entry.name ?? 'Guest', avatar: null } });

/**
 * An invented item type's side of the port: its settings keep per-person values
 * under `per_person`. Its definition documents name people's values under
 * `named` (which stays, as a lobby would still read it) and a fixed roster under
 * `launch` (which leaves the definition).
 */
export function fakeItemTypes() {
  const calls = [];
  return {
    calls,
    rekeyLegacyParameters({ itemType, parameters, keyMap }) {
      calls.push({ method: 'rekeyLegacyParameters', itemType });
      if (itemType?.id !== ITEM_TYPE.id || !parameters.per_person) return structuredClone(parameters);
      const perPerson = Object.fromEntries(Object.entries(parameters.per_person).map(([key, value]) => [keyMap[key] ?? key, value]));
      return { ...parameters, per_person: perPerson };
    },
    legacyDefinitionPeople({ document }) {
      if (!document || typeof document !== 'object') throw Object.assign(new Error('bad'), { code: 'invalid_document' });
      if (!document.named && !document.launch) return null;
      const { launch, ...stripped } = document;
      return { perParticipant: structuredClone(document.named ?? {}), stripped };
    },
    launchesDefinition: (item, definitionId) => item?.input === `${INPUT_PREFIX}${definitionId}`,
    mergeLegacyParameters({ itemType, parameters, perParticipant }) {
      if (itemType?.id !== ITEM_TYPE.id) return structuredClone(parameters);
      const perPerson = { ...parameters.per_person };
      for (const [key, value] of Object.entries(perParticipant)) {
        if (!Object.hasOwn(perPerson, key)) perPerson[key] = value;
      }
      return { ...parameters, per_person: perPerson };
    },
  };
}
