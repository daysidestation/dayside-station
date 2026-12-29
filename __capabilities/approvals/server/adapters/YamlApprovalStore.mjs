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
import { IApprovalStore } from '../application/ports/IApprovalStore.mjs';
import { ApprovalRequest } from '../domain/ApprovalRequest.mjs';

export const CLOSED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

const isMapping = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isDocument = (value) => isMapping(value) && isMapping(value.requests) && Object.values(value.requests).every(isMapping);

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
    const { found, value } = loadYamlForUpdate(this.#basePath(), isDocument);
    return found ? value.requests : {};
  }

  async list() {
    return Object.entries(this.#read()).map(([id, record]) => ApprovalRequest.restore({ ...record, id }));
  }

  async get(requestId) {
    const record = this.#read()[requestId];
    return record ? ApprovalRequest.restore({ ...record, id: requestId }) : null;
  }

  async save(request) {
    const requests = { ...this.#read(), [request.id]: toRecord(request) };
    const cutoff = this.#nowMs() - CLOSED_KEPT_MS;
    for (const [id, record] of Object.entries(requests)) {
      if (record.status !== 'pending' && (record.closedAt ?? record.raisedAt) < cutoff) delete requests[id];
    }
    saveYamlToPathAtomic(`${this.#basePath()}.yml`, { requests });
  }
}

export default YamlApprovalStore;
