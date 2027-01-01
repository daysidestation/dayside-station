/**
 * YamlSpeechSpendLedger — what each voice account has cost, kept in one YAML
 * file so a restart never resets a month's spend.
 *
 *   months:
 *     '2026-12':
 *       openai: { usd, chars, lines, days: { '2026-12-09': { usd, chars, lines } } }
 *
 * Writes are serialized in-process and atomic on disk. Thirteen months are
 * kept. A missing file is zero spend; an unreadable or corrupt one throws
 * (the use case then refuses new lines rather than guess).
 */
import { loadYamlForUpdate, saveYaml, strictYamlExists } from '#system/utils/FileIO.mjs';
import { ISpeechSpendLedger } from '../application/ports/ISpeechSpendLedger.mjs';

const KEEP_MONTHS = 13;
const round = (n) => Math.round(n * 1e6) / 1e6;
const isMap = value => Object.prototype.toString.call(value) === '[object Object]';
const monthKey = /^\d{4}-(0[1-9]|1[0-2])$/;

// Quoted decimals are usable. Null, booleans and empty strings would otherwise
// become a zero balance through Number(), reopening a spent budget.
function amount(value) {
  if (typeof value === 'string' && /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) value = Number(value);
  return Number.isFinite(value) && value >= 0 ? value : NaN;
}

function isBalance(row) {
  return isMap(row) && Number.isFinite(amount(row.usd)) &&
    ['chars', 'lines'].every(field => !Object.hasOwn(row, field) || Number.isSafeInteger(amount(row[field])));
}

function dayKey(key) {
  // js-yaml turns an unquoted date key into the local string for UTC midnight.
  const date = new Date(key);
  if (!Number.isFinite(date.getTime())) return null;
  const iso = date.toISOString();
  if (!iso.endsWith('T00:00:00.000Z')) return null;
  const day = iso.slice(0, 10);
  return key === day || key === date.toString() ? day : null;
}

function normalizeLedger(doc) {
  if (!isMap(doc) || !isMap(doc.months)) return false;
  for (const [month, accounts] of Object.entries(doc.months)) {
    if (!monthKey.test(month) || !isMap(accounts)) return false;
    for (const account of Object.values(accounts)) {
      if (!isBalance(account) || !isMap(account.days)) return false;
      const days = {};
      let sum = 0;
      for (const [key, balance] of Object.entries(account.days)) {
        const day = dayKey(key);
        if (!day?.startsWith(month + '-') || Object.hasOwn(days, day) || !isBalance(balance)) return false;
        days[day] = balance;
        sum += amount(balance.usd);
      }
      if (round(sum) !== round(amount(account.usd))) return false;
      account.days = days;
    }
  }
  return true;
}

function addCharge(balance = {}, usd, chars) {
  return {
    ...balance, usd: round(Number(balance.usd ?? 0) + usd),
    chars: Number(balance.chars ?? 0) + chars, lines: Number(balance.lines ?? 0) + 1,
  };
}

export class YamlSpeechSpendLedger extends ISpeechSpendLedger {
  #basePath;
  #chain = Promise.resolve();

  /** @param {{basePath: string}} deps the file path without extension */
  constructor({ basePath } = {}) {
    super();
    if (typeof basePath !== 'string' || !basePath) throw new Error('YamlSpeechSpendLedger requires a basePath');
    this.#basePath = basePath;
  }

  #read() {
    const { file, value = { months: {} } } = loadYamlForUpdate(this.#basePath, normalizeLedger);
    if (file === this.#basePath + '.yml' && strictYamlExists(this.#basePath + '.yaml')) {
      throw new Error('Conflicting speech ledgers. Reconcile the balances before retrying.');
    }
    return { file: file ?? this.#basePath, doc: value };
  }

  async spent(account, { day, month }) {
    await this.#chain;
    const entry = this.#read().doc.months[month]?.[account];
    return { dayUsd: Number(entry?.days?.[day]?.usd ?? 0), monthUsd: Number(entry?.usd ?? 0) };
  }

  async record(account, { day, month, usd, chars = 0 }) {
    const run = this.#chain.then(() => {
      const { file, doc } = this.#read();
      const months = { ...doc.months };
      const acct = months[month]?.[account];
      const cost = amount(usd);
      const count = amount(chars);
      months[month] = {
        ...(months[month] ?? {}),
        [account]: {
          ...addCharge(acct, cost, count),
          days: { ...acct?.days, [day]: addCharge(acct?.days?.[day], cost, count) },
        },
      };
      const kept = Object.keys(months).sort().slice(-KEEP_MONTHS);
      if (!kept.includes(month) || !normalizeLedger({ months })) throw new Error('Invalid speech charge or billing period');
      saveYaml(file, { ...doc, months: Object.fromEntries(kept.map((m) => [m, months[m]])) });
    });
    this.#chain = run.catch(() => {});
    return run;
  }
}

export default YamlSpeechSpendLedger;
