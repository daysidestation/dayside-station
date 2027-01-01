/**
 * YAML persistence for granted play time.
 *
 * Layout: `users/{userId}/apps/gaming/grants/{YYYY-MM-DD}.yml` — a list of
 * entries, folded to a balance on read. Mirrors the household economy's
 * date-segmented, append-only ledger, for the same reason: the record of who
 * granted what has to survive, and a single mutable total cannot be audited.
 *
 * Nothing is ever deleted. Revoking is an entry with a negative delta, so the
 * history shows the grant AND the revocation rather than neither.
 */
import path from 'path';
import { loadYamlForUpdate, saveYaml } from '#system/utils/FileIO.mjs';
import { preserveArcadeOriginal, readArcadeYaml } from './readArcadeYaml.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { IArcadeGameGrantLedger } from "../../application/ports/IArcadeGameGrantLedger.mjs";

export class YamlArcadeGameGrantLedger extends IArcadeGameGrantLedger {
  #configService; #logger;

  constructor({ configService, logger = console } = {}) {
    super();
    if (!configService) {
      throw new InfrastructureError('YamlArcadeGameGrantLedger requires configService', {
        code: 'MISSING_DEPENDENCY', dependency: 'configService',
      });
    }
    this.#configService = configService;
    this.#logger = logger;
  }

  #path(userId, isoDate) {
    return path.join(
      this.#configService.getUserDir(userId), 'apps', 'gaming', 'grants', String(isoDate).slice(0, 10),
    );
  }

  #read(userId, isoDate) {
    const { file, found, value, malformed } = readArcadeYaml(this.#path(userId, isoDate),
      path => loadYamlForUpdate(path, rows => rows == null || Array.isArray(rows)));
    if (!found) return { file, entries: [] };
    if (!malformed && value == null) return { file, entries: [], empty: true };
    if (!Array.isArray(value) || !value.every(row => Number.isFinite(row?.deltaMs)
      || (typeof row?.deltaMs === 'string' && row.deltaMs.trim() && Number.isFinite(Number(row.deltaMs))))) {
      throw new InfrastructureError('Restore the Arcade grant list including all revocations', { code: 'ARCADE_GRANT_UNREADABLE' });
    }
    return { file, entries: value };
  }

  async forUserOn(userId, isoDate) {
    if (!userId) return { grantedMs: 0, entries: [] };
    let entries = [];
    try {
      ({ entries } = this.#read(userId, isoDate));
    } catch (error) {
      // An unreadable ledger must read as NO time, never as unlimited.
      this.#logger.warn?.('arcade.grant.ledger_unreadable', { userId, isoDate, code: error.code });
      return { grantedMs: 0, entries: [] };
    }
    const grantedMs = entries.reduce((total, entry) => total + (Number(entry?.deltaMs) || 0), 0);
    return { grantedMs: Math.max(0, grantedMs), entries };
  }

  async append(userId, isoDate, entry) {
    const { file, entries, empty } = this.#read(userId, isoDate);
    if (empty) preserveArcadeOriginal(file);
    const row = {
      at: entry.at || new Date().toISOString(),
      deltaMs: Number(entry.deltaMs) || 0,
      by: entry.by || null,
      reason: entry.reason || null,
    };
    entries.push(row);
    saveYaml(file, entries, { noRefs: true });
    return row;
  }
}

export default YamlArcadeGameGrantLedger;
