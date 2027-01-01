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
  // QuickInputLedger uses new Date(value), so seconds or a short integer
  // would become a date in 1970 and erase a potentially recent receipt.
  if (Number.isSafeInteger(value)) return value >= 1e12 && value < 1e13;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|[ T]\d{2}:\d{2})/.test(value)) return false;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

const counter = value => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
const validCounter = value => Number.isSafeInteger(counter(value)) && counter(value) >= 0;
const ids = value => Array.isArray(value) && value.every(id => typeof id === 'string' && id.length > 0);

function validReceipt(row) {
  return ['saved', 'echoSent', 'followUpSent'].every(key => !Object.hasOwn(row, key) || typeof row[key] === 'boolean')
    && (!Object.hasOwn(row, 'outcome') || typeof row.outcome === 'string');
}

function validLedger(data) {
  if (!isRecord(data)) return false;
  if (Object.keys(data).length && !['memos', 'inputs', 'days'].some(key => Object.hasOwn(data, key))) return false;
  for (const key of ['memos', 'inputs', 'days']) {
    if (Object.hasOwn(data, key) && (!isRecord(data[key]) || !Object.values(data[key]).every(isRecord))) return false;
  }
  // QuickInputLedger expires receipts by startedAt. A missing timestamp
  // would silently erase the receipt during an unrelated update.
  if (!Object.values(data.inputs ?? {}).every(row => validReceipt(row) && validStart(row.startedAt))) return false;
  if (!Object.values(data.memos ?? {}).every(row => validReceipt(row)
    && (!Object.hasOwn(row, 'startedAt') || validStart(row.startedAt)))) return false;
  return Object.entries(data.days ?? {}).every(([date, day]) =>
    /^\d{4}-\d{2}-\d{2}$/.test(date) && validStart(date)
    && (Object.hasOwn(day, 'inputIds') || Object.hasOwn(day, 'memoIds'))
    && ['inputIds', 'memoIds'].every(key => !Object.hasOwn(day, key) || ids(day[key]))
    && validCounter(day.bytes) && (!Object.hasOwn(day, 'attempts') || validCounter(day.attempts)));
}

function sharedLedger(stored) {
  if (!stored) return null;
  const result = { ...stored };
  // Before typed notes, memo ids and receipts were unqualified. Import once,
  // keeping the original map but never reviving expired inputs on a later read.
  if (stored.memos && !stored.voiceReceiptsImported) {
    const inputs = { ...stored.inputs };
    for (const [id, row] of Object.entries(stored.memos)) {
      if (!row.startedAt) continue;
      const key = `voice:${id}`;
      inputs[key] ??= row.outcome === 'empty' ? { ...row, outcome: 'empty_transcription' } : row;
      result.voiceReceiptsImported = true;
    }
    if (result.voiceReceiptsImported) result.inputs = inputs;
  }
  if (stored.days) {
    result.days = Object.fromEntries(Object.entries(stored.days).map(([date, day]) => {
      const inputIds = [...(day.inputIds ?? [])];
      for (const id of day.memoIds ?? []) {
        if (!inputIds.includes(`voice:${id}`)) inputIds.push(`voice:${id}`);
      }
      // Every distinct input cost at least one attempt, even before retries
      // had a counter of their own.
      return [date, { ...day, inputIds, bytes: counter(day.bytes),
        attempts: Math.max(inputIds.length, counter(day.attempts ?? 0)) }];
    }));
  }
  return result;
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
    try {
      return sharedLedger(readJournalistRecord(this.#dataService.user, RELATIVE_PATH, username, validLedger,
        'memo ledger', 'MEMO_LEDGER_READ_FAILED'));
    } catch {
      throw new InfrastructureError('Restore access or repair the memo ledger with its receipts and daily usage before retrying.', {
        code: 'MEMO_LEDGER_READ_FAILED',
      });
    }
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
