/**
 * YAML persistence for syllabi (__docs/reference/school/enrollment.md §4).
 *
 *   <dataDir>/household/school/plans/syllabi/{syllabusId}.yml
 *
 * Same posture as the sibling `YamlAssignmentStore`: parent-editable by hand,
 * atomic replace, one serialized write chain, and a refusal to clobber a file
 * that is currently unparseable — an admin mid-edit must not lose their work
 * to a console save.
 *
 * Archival is a soft delete (`archivedAt`), never an unlink: an enrollment
 * keeps a `syllabusId` as provenance, and the drawer must still be able to
 * name where an enrollment came from after the syllabus stops being offered.
 */
import path from 'path';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { DomainInvariantError } from '#domains/core/errors/index.mjs';
import { loadYamlForUpdate, readDirectory, resolveYamlPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const YAML_FILE_RE = /\.(yml|yaml)$/;

const isSafeId = (id) => typeof id === 'string' && SLUG.test(id);

export class YamlSyllabusStore {
  #configService;
  #logger;
  #writeChain = Promise.resolve();

  constructor(config = {}) {
    if (!config.configService || typeof config.configService.getHouseholdPath !== 'function') {
      throw new Error('YamlSyllabusStore: configService with getHouseholdPath() is required');
    }
    this.#configService = config.configService;
    this.#logger = config.logger || console;
  }

  #root() { return this.#configService.getHouseholdPath('school/plans/syllabi'); }

  #read(syllabusId, forUpdate = false) {
    const base = path.join(this.#root(), syllabusId);
    try {
      const { file, value } = loadYamlForUpdate(base, raw => isRecord(raw) && raw.syllabusId === syllabusId);
      if (file?.endsWith('.yml') && resolveYamlPath(base + '.yaml')) {
        throw new Error('Multiple files for this syllabus');
      }
      return { file: file ?? base + '.yml', value: value ?? null };
    } catch (error) {
      const file = error.file ?? error.path ?? base;
      this.#logger.error?.('school.syllabus.file-corrupt', { syllabusId, file });
      if (forUpdate) {
        throw new DomainInvariantError(
          `syllabus file '${syllabusId}' is corrupt — refusing to overwrite it`,
          { code: 'SYLLABUS_CORRUPT', details: { syllabusId, file } },
        );
      }
      return { value: null };
    }
  }

  async get(syllabusId) {
    if (!isSafeId(syllabusId)) return null;
    return this.#read(syllabusId).value;
  }

  async list() {
    let names;
    try {
      names = readDirectory(this.#root());
    } catch {
      return [];
    }
    const ids = names
      .filter((n) => YAML_FILE_RE.test(n))
      .map((n) => n.replace(YAML_FILE_RE, ''))
      .filter(isSafeId)
      .sort();
    const records = ids.map((id) => this.#read(id).value);
    return records.filter((r) => r && !r.archivedAt);
  }

  #change(syllabusId, update) {
    const queued = this.#writeChain.then(() => {
      const { file, value } = this.#read(syllabusId, true);
      const stored = update(value);
      if (stored) saveYamlToPathAtomic(file, stored, { noRefs: true, preserveMode: true });
      return stored;
    });
    this.#writeChain = queued.catch(() => {});
    return queued;
  }

  async put(record) {
    const { syllabusId } = record ?? {};
    if (!isSafeId(syllabusId)) throw new Error(`YamlSyllabusStore: unsafe syllabusId: ${syllabusId}`);
    const stored = { ...record, updatedAt: record.updatedAt ?? new Date().toISOString() };
    return this.#change(syllabusId, () => stored);
  }

  async archive(syllabusId, { archivedBy = null, at = new Date().toISOString() } = {}) {
    if (!isSafeId(syllabusId)) return null;
    return this.#change(syllabusId, current => current && { ...current, archivedAt: at, archivedBy, updatedAt: at });
  }
}

export default YamlSyllabusStore;
