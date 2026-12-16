/**
 * The legacy program files (`agendas/series/<s>/`), kept only for the one-way
 * housekeeping steps already in the live ledger (their `ctx.programs`);
 * nothing at runtime reads or writes them since Phase 10, and the Phase 10
 * data steps archive and remove them. PR 3 deletes this with those steps.
 */
import path from 'node:path';
import { createHash } from 'node:crypto';
import yaml from 'js-yaml';
import {
  readDirectory,
  readTextFromPath,
  saveYamlToPathAtomic,
  writeFileAtomic,
} from '#system/utils/FileIO.mjs';
import { validateProgram, validateSeriesV2, validateWrittenPlan } from '../domain/programContract.mjs';
import { sharedAgendaWriteLanes } from './AgendaWriteLanes.mjs';
import { OccurrenceId } from '../domain/ids.mjs';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const YAML_FILE = '.yml';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function safe(value) {
  if (typeof value !== 'string' || !SAFE_ID.test(value) || value === '..') {
    throw fail('invalid_id', 'Invalid path identity');
  }
  return value;
}

function sha256(text) {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

/** sha256 of a document's content, independent of key order and YAML layout. */
function contentSha(document) {
  const sorted = (value) => {
    if (Array.isArray(value)) {
      return value.map(sorted);
    }
    if (value && typeof value === 'object') {
      const keys = Object.keys(value).sort();
      return Object.fromEntries(keys.map((key) => [key, sorted(value[key])]));
    }
    return value;
  };
  return sha256(JSON.stringify(sorted(document)));
}

function readText(file) {
  try {
    return readTextFromPath(file);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function parseYaml(raw) {
  try {
    return yaml.load(raw);
  } catch {
    throw fail('invalid_document', 'Unreadable document');
  }
}

function listNames(directory) {
  try {
    return readDirectory(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

export class YamlProgramStore {
  constructor({ pathForHousehold, lanes = sharedAgendaWriteLanes, assertWritable = () => {} }) {
    if (typeof pathForHousehold !== 'function') {
      throw new Error('pathForHousehold required');
    }
    this.pathForHousehold = pathForHousehold;
    this.lanes = lanes;
    this.assertWritable = assertWritable;
  }

  /* ---------- paths and lane ---------- */

  seriesDir({ householdId, seriesId }) {
    const householdDir = this.pathForHousehold(safe(householdId));
    return path.join(householdDir, 'agendas', 'series', safe(seriesId));
  }

  file(ids, ...parts) {
    return path.join(this.seriesDir(ids), ...parts);
  }

  /** Same key as the plan repository, so both writers share one lane per series. */
  laneKey({ householdId, seriesId }) {
    return JSON.stringify([safe(householdId), safe(seriesId)]);
  }

  withSeriesLane(ids, fn) {
    return this.lanes.withSeriesLane(this.laneKey(ids), fn);
  }

  checkOwner(document, { householdId, seriesId }) {
    if (document?.household_id !== householdId || document?.series_id !== seriesId) {
      throw fail('invalid_document', 'Document belongs to another series');
    }
  }

  /* ---------- series ---------- */

  /** The ids of every series folder of a household. */
  async listSeriesIds({ householdId }) {
    const root = path.join(this.pathForHousehold(safe(householdId)), 'agendas', 'series');
    let entries;
    try {
      entries = readDirectory(root, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }
    return entries
      .filter((entry) => entry.isDirectory() && SAFE_ID.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  }

  /** A v2 series is validated; any other schema is returned as read, for the caller to refuse. */
  async readSeries(ids) {
    const raw = readText(this.file(ids, 'series.yml'));
    if (raw === null) {
      return null;
    }
    const document = parseYaml(raw);
    if (document?.schema === 'agenda-series/v2') {
      if (!validateSeriesV2(document).valid) {
        throw fail('invalid_document', 'Invalid series');
      }
      this.checkOwner(document, ids);
    }
    return { document, digest: sha256(raw) };
  }

  async readProgram(ids) {
    const raw = readText(this.file(ids, 'program.yml'));
    if (raw === null) {
      return null;
    }
    const document = parseYaml(raw);
    if (!validateProgram(document).valid) {
      throw fail('invalid_document', 'Invalid program');
    }
    this.checkOwner(document, ids);
    return { document, digest: sha256(raw) };
  }

  async writeProgram({ householdId, seriesId, document }) {
    const ids = { householdId, seriesId };
    this.assertWritable(ids);
    const validation = validateProgram(document);
    if (!validation.valid) {
      throw Object.assign(fail('invalid_document', 'Invalid program'), { errors: validation.errors });
    }
    this.checkOwner(document, ids);
    const file = this.file(ids, 'program.yml');
    // program.digest names the bytes this store last wrote. Before the program
    // is replaced it also names the content about to be written ("pending"),
    // so a crash on either side of the program write never reads as a hand edit.
    const recorded = readText(this.file(ids, 'program.digest'));
    const current = recorded?.split('\n')[0] ?? '';
    this.recordDigest(ids, `${current}\npending ${contentSha(document)}\n`);
    this.saveProgramFile(file, document);
    const digest = sha256(readTextFromPath(file));
    this.recordDigest(ids, `${digest}\n`);
    return { digest };
  }

  saveProgramFile(file, document) {
    saveYamlToPathAtomic(file, document, { durable: true });
  }

  recordDigest(ids, text) {
    writeFileAtomic(this.file(ids, 'program.digest'), text);
  }

  /** True when program.yml is not the file this store last wrote (or was writing). */
  async externalWrite(ids) {
    const raw = readText(this.file(ids, 'program.yml'));
    if (raw === null) {
      return false;
    }
    const recorded = readText(this.file(ids, 'program.digest'));
    if (recorded === null) {
      return true;
    }
    const [bytes, pendingLine] = recorded.trim().split('\n');
    if (bytes === sha256(raw)) {
      return false;
    }
    const pending = pendingLine?.startsWith('pending ') ? pendingLine.slice('pending '.length) : null;
    if (!pending) {
      return true;
    }
    try {
      return contentSha(yaml.load(raw)) !== pending;
    } catch {
      return true;
    }
  }

  /* ---------- journal ---------- */

  /**
   * The meeting on `date` (`sequence` 1+: a further meeting that day, a bonus);
   * a date (or series) that cannot name one is `invalid_id`.
   */
  occurrenceId(ids, date, sequence = 0) {
    try {
      return OccurrenceId.of(ids.seriesId, date, sequence);
    } catch {
      throw fail('invalid_id', 'Invalid meeting date');
    }
  }

  occurrenceFile(ids, date, sequence = 0) {
    return this.file(ids, 'plans', `${this.occurrenceId(ids, date, sequence).legacyPlanId()}${YAML_FILE}`);
  }

  /** The written list of the meeting on `date` (`sequence`: a further meeting that day), or null. */
  async readOccurrence({ householdId, seriesId, date, sequence = 0 }) {
    const ids = { householdId, seriesId };
    const raw = readText(this.occurrenceFile(ids, date, sequence));
    if (raw === null) {
      return null;
    }
    const document = parseYaml(raw);
    if (!validateWrittenPlan(document).valid || document.meeting_on !== date || document.plan_id !== this.occurrenceId(ids, date, sequence).legacyPlanId()) {
      throw fail('invalid_document', 'Invalid written list');
    }
    this.checkOwner(document, ids);
    return { document, digest: sha256(raw) };
  }

  /** A written list, saved under its plan id (a bonus's names its sequence: `occ-<date>-<n>`). */
  async writeOccurrence({ householdId, seriesId, plan }) {
    const ids = { householdId, seriesId };
    this.assertWritable(ids);
    const validation = validateWrittenPlan(plan);
    const occurrence = validation.valid ? OccurrenceId.tryParse(plan.plan_id, { seriesId }) : null;
    if (!validation.valid || !occurrence || occurrence.date !== plan.meeting_on || plan.plan_id !== occurrence.legacyPlanId()) {
      throw Object.assign(fail('invalid_document', 'Invalid written list'), { errors: validation.errors });
    }
    this.checkOwner(plan, ids);
    saveYamlToPathAtomic(this.occurrenceFile(ids, plan.meeting_on, occurrence.sequence), plan, { durable: true });
  }

  /**
   * Every written list of the series, oldest first: { date, document, digest }.
   * A file that cannot be read as a written list is { date, document: null, broken: true },
   * so one hand-broken file never stops the series. A further meeting's list
   * (`occ-<date>-<n>`, a bonus) is not listed: its readers here are keyed by date.
   */
  async listOccurrences(ids) {
    const dates = listNames(this.file(ids, 'plans'))
      .filter((name) => name.endsWith(YAML_FILE))
      .map((name) => name.slice(0, -YAML_FILE.length))
      .map((stem) => ({ stem, id: OccurrenceId.tryParse(stem, { seriesId: ids.seriesId }) }))
      .filter(({ stem, id }) => id && id.sequence === 0 && id.legacyPlanId() === stem)
      .map(({ id }) => id.date)
      .sort();
    const result = [];
    for (const date of dates) {
      try {
        const entry = await this.readOccurrence({ ...ids, date });
        result.push({ date, ...entry });
      } catch (error) {
        if (error.code !== 'invalid_document') {
          throw error;
        }
        result.push({ date, document: null, broken: true });
      }
    }
    return result;
  }
}
