/**
 * The household earn rules at `<household>/economy/earn-rules.yml`, with every
 * superseded revision archived at `<household>/economy/earn-rules.history/NNNN.yml`.
 *
 * Read fresh on every call (a rate edit from the teacher console must take
 * effect without a restart — unlike the startup-cached `economy` app config).
 * Missing reads as null (the service falls back to its built-in defaults); a
 * CORRUPT file throws, because quietly pricing a week at the defaults when the
 * household had set its own rates would be a wrong answer that looks right.
 */
import path from 'path';
import { isDeepStrictEqual } from 'node:util';
import { getLinkStatsIfPresent, loadYamlForUpdate, readDirectory, saveYamlToPathAtomic, strictYamlExists } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';
import { DEFAULT_RULESET, validateRuleset } from '../../domain/earnings/index.mjs';
import { IEarnRulesStore } from "../../application/ports/IEarnRulesStore.mjs";

const FILE = 'economy/earn-rules.yml';
const HISTORY = 'economy/earn-rules.history';
const archiveName = revision => String(revision).padStart(4, '0') + '.yml';

function staleRules() {
  return new ValidationError('Earn rules changed. Reload before saving.', {
    code: 'STALE_RULES', field: 'baseRevision',
  });
}

function unreadable() {
  return new InfrastructureError('Cannot read earn-rules. Verify access and restore the affected revision.', {
    code: 'CONFIG_UNREADABLE',
  });
}

export class YamlEarnRulesStore extends IEarnRulesStore {
  #configService;
  #logger;
  #writeChain = Promise.resolve();

  constructor({ configService, logger = console } = {}) {
    super();
    if (!configService?.getHouseholdPath) throw new Error('YamlEarnRulesStore requires configService');
    this.#configService = configService;
    this.#logger = logger;
  }

  #path(rel) {
    return this.#configService.getHouseholdPath(rel);
  }

  #load(file, { archivedRevision } = {}) {
    try {
      if (strictYamlExists(file.replace(/\.yml$/, '.yaml'))) throw unreadable();
      const { found, value: doc } = loadYamlForUpdate(file, isRecord);
      if (!found) return null;
      // A readable document with an invalid rules list has a public validation
      // response. Keep it distinct from storage and revision failures.
      if (archivedRevision === undefined && !Array.isArray(doc.rules)) validateRuleset(doc);
      if (!Array.isArray(doc.rules) || !doc.rules.every(isRecord) || (doc.users != null && !isRecord(doc.users))
          || !Number.isSafeInteger(doc.revision) || doc.revision < 0
          || (archivedRevision !== undefined && doc.revision !== archivedRevision)) throw unreadable();
      // Archived rules written before the award rename remain readable.
      for (const rule of doc.rules) {
        if (rule?.gem && !rule.award) {
          rule.award = rule.gem;
          delete rule.gem;
        }
      }
      return doc;
    } catch (err) {
      if (err instanceof ValidationError && err.code === 'INVALID_EARN_RULES') throw err;
      // A YAML exception can contain a child's details or the actual rates.
      this.#logger.error?.('economy.earn-rules.corrupt', { code: err.code ?? 'READ_FAILED', archivedRevision });
      throw unreadable();
    }
  }

  #historyNames() {
    const dir = this.#path(HISTORY);
    try {
      if (!getLinkStatsIfPresent(dir)) return [];
      const names = readDirectory(dir).filter(name => /^\d{4,}\.ya?ml$/.test(name));
      if (names.some(name => archiveName(Number.parseInt(name, 10)) !== name)) throw unreadable();
      return names.sort((a, b) => Number.parseInt(b, 10) - Number.parseInt(a, 10));
    } catch (err) {
      this.#logger.error?.('economy.earn-rules.corrupt', { code: err.code ?? 'READ_FAILED', history: true });
      throw unreadable();
    }
  }

  #current() {
    const current = this.#load(this.#path(FILE));
    if (current) return current;
    // A missing head with prior household edits cannot safely revert to
    // built-in pricing. An interrupted first scheduled edit may have archived
    // only the unchanged built-in revision before publishing revision one.
    const names = this.#historyNames();
    if (names.length) {
      if (names.length !== 1 || names[0] !== archiveName(0)) throw unreadable();
      const first = this.#load(path.join(this.#path(HISTORY), names[0]), { archivedRevision: 0 });
      if (!first || !isDeepStrictEqual(validateRuleset(first), validateRuleset(DEFAULT_RULESET))) throw unreadable();
    }
    return null;
  }

  async read() {
    return this.#current();
  }

  async write(doc, { previous = null } = {}) {
    const run = this.#writeChain.then(() => {
      // Re-read inside the queue. Two callers may have calculated separate
      // edits from the same revision, even through separate service objects.
      const current = this.#current();
      const revision = current?.revision ?? 0;
      if (doc?.revision !== revision + 1 || !Number.isSafeInteger(doc.revision)
          || (previous && previous.revision !== revision)) throw staleRules();
      validateRuleset(doc);
      if (current) {
        const [latest] = this.#historyNames();
        if (latest && Number.parseInt(latest, 10) > revision) throw staleRules();
        const stored = validateRuleset(current);
        if (previous && !isDeepStrictEqual(stored, validateRuleset(previous))) throw staleRules();
      }

      const file = this.#path(FILE);
      const stat = getLinkStatsIfPresent(file);
      if (stat && !stat.isFile()) throw unreadable();
      // Archive the stored document, preserving extra fields the editor's
      // normalized projection does not know. A first scheduled change must
      // also pin the default rates that apply until its effective Monday.
      const prior = current ?? (doc.effectiveFrom ? validateRuleset(DEFAULT_RULESET) : null);
      if (prior) {
        const archive = path.join(this.#path(HISTORY), archiveName(revision));
        const existing = this.#load(archive, { archivedRevision: revision });
        if (existing) {
          // Publication can fail after a successful archive. Leave identical
          // history byte-for-byte intact and never replace a conflicting copy.
          if (!isDeepStrictEqual(existing, prior)) throw staleRules();
        } else {
          saveYamlToPathAtomic(archive, prior, { durable: true, newFileMode: stat ? stat.mode & 0o777 : undefined });
        }
      }
      saveYamlToPathAtomic(file, doc, { durable: true, preserveMode: true });
    });
    this.#writeChain = run.catch(() => {});
    return run;
  }

  async history() {
    return this.#historyNames().map(name => {
      const prior = this.#load(path.join(this.#path(HISTORY), name), { archivedRevision: Number.parseInt(name, 10) });
      if (!prior) throw unreadable();
      return prior;
    });
  }
}

export default YamlEarnRulesStore;
