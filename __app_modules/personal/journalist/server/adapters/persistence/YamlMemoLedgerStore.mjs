/**
 * YamlMemoLedgerStore - a user's Journalist quick-input ledger as one YAML
 * document. It began as the voice memo ledger and keeps that file; typed
 * notes are recorded in it too.
 *
 * Implements IMemoLedgerStore.
 * Data stored at: users/{username}/apps/journalist/memo_ledger.yml
 *
 * @module adapters/persistence/yaml
 */

import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { IMemoLedgerStore } from '../../application/ports/IMemoLedgerStore.mjs';
import { readJournalistRecord } from './readJournalistRecord.mjs';

const RELATIVE_PATH = 'apps/journalist/memo_ledger';

function validStart(value) {
  // YAML can already have parsed an unquoted timestamp. For text, require
  // a calendar day before trusting Date.parse, which even accepts "1".
  if (value instanceof Date) return Number.isFinite(value.getTime());
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|[ T]\d{2}:\d{2})/.test(value)) return false;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

function validLedger(data) {
  if (!isRecord(data)) return false;
  if (Object.keys(data).length && !['memos', 'inputs', 'days'].some(key => Object.hasOwn(data, key))) return false;
  for (const key of ['memos', 'inputs', 'days']) {
    if (Object.hasOwn(data, key) && (!isRecord(data[key]) || !Object.values(data[key]).every(isRecord))) return false;
  }
  // QuickInputLedger expires receipts by startedAt. A missing timestamp
  // would silently erase the receipt during an unrelated update.
  if (!Object.values(data.inputs ?? {}).every(row => validStart(row.startedAt))) return false;
  return Object.values(data.days ?? {}).every(day =>
    (!Object.hasOwn(day, 'inputIds') || (Array.isArray(day.inputIds) && day.inputIds.every(id => typeof id === 'string')))
    && ['bytes', 'attempts'].every(key => !Object.hasOwn(day, key) || (Number.isFinite(day[key]) && day[key] >= 0)));
}

export class YamlMemoLedgerStore extends IMemoLedgerStore {
  #dataService;
  #logger;

  constructor({ dataService, logger = console } = {}) {
    super();
    if (!dataService?.user?.readStrictEntry || !dataService?.user?.write) {
      throw new InfrastructureError('YamlMemoLedgerStore requires dataService', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'dataService',
      });
    }
    this.#dataService = dataService;
    this.#logger = logger;
  }

  read(username) {
    return readJournalistRecord(this.#dataService.user, RELATIVE_PATH, username, validLedger,
      'memo ledger', 'MEMO_LEDGER_READ_FAILED');
  }

  write(username, ledger) {
    const current = this.read(username);
    if (!validLedger(ledger)) throw new InfrastructureError('Invalid memo ledger', { code: 'MEMO_LEDGER_INVALID' });
    const stored = Boolean(this.#dataService.user.write(RELATIVE_PATH, { ...current, ...ledger }, username));
    if (!stored) this.#logger.error?.('journalist.memo.ledger.writeFailed', { username });
    return stored;
  }
}

export default YamlMemoLedgerStore;
