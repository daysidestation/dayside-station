/**
 * YamlApprovalAuditLog: IApprovalAuditLog as one YAML list per local day,
 * `household/history/approvals/<YYYY-MM-DD>.yml`. Rows are only ever added.
 * Each row's `at` is written as an ISO time; the rows carry no message text,
 * nonce or signature (the use cases never put them in).
 *
 * @module approvals/adapters/YamlApprovalAuditLog
 */
import { loadYamlForUpdate, saveYaml, strictYamlExists } from '#system/utils/FileIO.mjs';
import { IApprovalAuditLog } from '../application/ports/IApprovalAuditLog.mjs';
import { localDay } from '../domain/ApprovalTerms.mjs';

const ISO_FIELDS = ['at', 'expiresAt', 'validUntil'];
const auditRows = value => Array.isArray(value) && value.every(row => Object.prototype.toString.call(row) === '[object Object]');

export class YamlApprovalAuditLog extends IApprovalAuditLog {
  #directory; #timezone;

  /** @param {{directory: () => string, timezone: () => string}} deps */
  constructor({ directory, timezone }) {
    super();
    if (typeof directory !== 'function' || typeof timezone !== 'function') throw new TypeError('YamlApprovalAuditLog requires directory and timezone');
    this.#directory = directory;
    this.#timezone = timezone;
  }

  async append(row) {
    const day = localDay(row.at, this.#timezone());
    const base = `${this.#directory()}/${day}`;
    const { file, value: rows = [] } = loadYamlForUpdate(base, auditRows);
    if (file === base + '.yml' && strictYamlExists(base + '.yaml')) {
      throw new Error('Conflicting approval audit files. Reconcile this day before retrying.');
    }
    const written = { ...row };
    for (const field of ISO_FIELDS) if (Number.isFinite(written[field])) written[field] = new Date(written[field]).toISOString();
    rows.push(written);
    saveYaml(file ?? base, rows);
  }
}

export default YamlApprovalAuditLog;
