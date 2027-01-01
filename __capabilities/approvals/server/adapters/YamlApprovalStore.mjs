/**
 * YamlApprovalStore: IApprovalStore as one household YAML file
 * (`household/state/approvals/requests.yml`), `{requests: {<id>: {...}}}`.
 *
 * Holds every open request and every closed one for 30 days (a grant's end is
 * still due within that time; the audit log keeps the history). Read with
 * `loadYamlForUpdate` (absent is empty; unreadable, malformed or any other shape
 * throws, on reads and before a save) and written atomically. Times are
 * epoch milliseconds in the file, as the domain keeps them. The deny message is
 * kept for the requester; nonces never reach this file.
 *
 * @module approvals/adapters/YamlApprovalStore
 */
import { loadYamlForUpdate, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { IApprovalStore } from '../application/ports/IApprovalStore.mjs';
import { ApprovalRequest, isRequestId, REQUEST_STATUSES } from '../domain/ApprovalRequest.mjs';

export const CLOSED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

// A challenge belongs to one delivery and cannot survive a restart. Reject an
// unsafe document intact instead of copying or silently stripping proof fields.
const transient = new Set([
  'challenge', 'challengeid', 'nonce', 'nonceid', 'proof', 'signature',
  'credential', 'credentials', 'password', 'token', 'accesstoken', 'refreshtoken', 'secret', 'privatekey', 'apikey',
]);
function hasTransientField(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  return Object.entries(value).some(([key, child]) =>
    transient.has(key.replace(/[-_]/g, '').toLowerCase()) || hasTransientField(child, seen));
}

const epoch = value => Number.isSafeInteger(value) && value >= 0;
const rows = value => value == null || (Array.isArray(value) && value.every(isRecord));
// Validate before applying retention. Older closed requests can use raisedAt
// as their retention start when closedAt was not recorded.
const validRequest = (id, row) => isRequestId(id) && isRecord(row) && REQUEST_STATUSES.includes(row.status)
  && epoch(row.raisedAt) && (row.closedAt == null || (epoch(row.closedAt) && row.closedAt >= row.raisedAt))
  && rows(row.notified) && rows(row.decisions);
const isDocument = value => isRecord(value) && isRecord(value.requests)
  && Object.entries(value.requests).every(([id, row]) => validRequest(id, row)) && !hasTransientField(value);

function toRecord(request) {
  return {
    typeId: request.typeId,
    subjectId: request.subjectId,
    deviceId: request.deviceId,
    item: request.item,
    note: request.note,
    status: request.status,
    raisedAt: request.raisedAt,
    expiresAt: request.expiresAt,
    notified: request.notified.map((n) => ({ ...n })),
    decisions: request.decisions.map((d) => ({ ...d, terms: d.terms ? { ...d.terms } : null })),
    terms: request.terms ? { ...request.terms } : null,
    validUntil: request.validUntil,
    message: request.message,
    closedAt: request.closedAt,
    grantEnded: request.grantEnded,
  };
}

export class YamlApprovalStore extends IApprovalStore {
  #basePath; #nowMs;

  /** @param {{basePath: () => string, nowMs?: () => number}} deps - the file's path without extension */
  constructor({ basePath, nowMs = () => Date.now() }) {
    super();
    if (typeof basePath !== 'function') throw new TypeError('YamlApprovalStore requires basePath');
    this.#basePath = basePath;
    this.#nowMs = nowMs;
  }

  #read() {
    const base = this.#basePath();
    const { file, value } = loadYamlForUpdate(base, isDocument);
    return { file: file ?? `${base}.yml`, document: value ?? { requests: {} } };
  }

  async list() {
    return Object.entries(this.#read().document.requests).map(([id, record]) => ApprovalRequest.restore({ ...record, id }));
  }

  async get(requestId) {
    const record = this.#read().document.requests[requestId];
    return record ? ApprovalRequest.restore({ ...record, id: requestId }) : null;
  }

  async save(request) {
    const { file, document } = this.#read();
    const next = { ...document.requests[request.id], ...toRecord(request) };
    if (!validRequest(request.id, next) || hasTransientField(next)) throw new Error('Cannot save an invalid approval request');
    const requests = { ...document.requests, [request.id]: next };
    const cutoff = this.#nowMs() - CLOSED_KEPT_MS;
    for (const [id, record] of Object.entries(requests)) {
      if (record.status !== 'pending' && (record.closedAt ?? record.raisedAt) < cutoff) delete requests[id];
    }
    saveYamlToPathAtomic(file, { ...document, requests }, { preserveMode: true });
  }
}

export default YamlApprovalStore;
