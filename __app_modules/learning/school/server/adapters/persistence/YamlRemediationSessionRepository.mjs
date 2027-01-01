import path from 'node:path';
import { IRemediationSessionRepository } from "../../application/ports/IRemediationSessionRepository.mjs";
import { DomainInvariantError } from '#domains/core/errors/index.mjs';
import {
  getLinkStatsIfPresent, keepUnreadableCopy, loadYamlForUpdate, readBinaryFromPath,
  readDirectory, saveYamlToPathAtomic,
} from '#system/utils/FileIO.mjs';
import { readSchoolRecord } from './readSchoolRecord.mjs';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{2,95}$/;
const RECORD_SCHEMA = 'school.remediation-session-record/v1';
const INDEX_SCHEMA = 'school.remediation-session-index/v1';
const AVAILABLE = new Set(['offered', 'active']);
const mapping = value => Object.prototype.toString.call(value) === '[object Object]';
const loadRecord = file => readSchoolRecord('remediation record', () => loadYamlForUpdate(file, mapping).value ?? null);

// The index is derived. Preserve even damaged sessions' names so a later
// repair makes them visible without a second rebuild. Never follow links.
function recoverIndex(file, { damaged, forUpdate }) {
  const directory = path.dirname(file);
  if (!damaged && !getLinkStatsIfPresent(directory)) return [];
  const ids = readDirectory(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.yml'))
    .map(entry => entry.name.slice(0, -4))
    .filter(id => SAFE_ID.test(id))
    .sort();
  if (forUpdate && damaged) {
    if (!ids.length || !getLinkStatsIfPresent(file)?.isFile()) {
      throw invariant('Cannot verify a replacement remediation index', 'INVALID_REMEDIATION_SESSION_INDEX');
    }
    const copy = keepUnreadableCopy(file);
    if (!copy || !getLinkStatsIfPresent(copy)?.isFile() || !readBinaryFromPath(copy).equals(readBinaryFromPath(file))) {
      throw invariant('Cannot preserve the remediation index', 'INVALID_REMEDIATION_SESSION_INDEX');
    }
  }
  return ids;
}

/** Atomic YAML persistence for the generic School remediation aggregate. */
export class YamlRemediationSessionRepository extends IRemediationSessionRepository {
  #directory; #io; #logger; #writeChain = Promise.resolve();

  constructor({ directory, io = {}, logger = null } = {}) {
    super();
    if (typeof directory !== 'string' || !directory) {
      throw new Error('YamlRemediationSessionRepository requires directory');
    }
    this.#directory = directory;
    this.#logger = logger;
    this.#io = { load: io.load ?? loadRecord, save: io.save ?? saveYamlToPathAtomic };
  }

  async createOffer(session) {
    return this.#mutate(session.sessionId, (record, exists) => {
      if (exists) {
        if (record.session.source?.externalId !== session.source?.externalId
            || record.session.learnerId !== session.learnerId) {
          throw invariant('Remediation session ID collision', 'REMEDIATION_SESSION_COLLISION');
        }
        return { status: 'existing', session: structuredClone(record.session) };
      }
      record.session = structuredClone(session);
      return { status: 'created', session: structuredClone(record.session) };
    }, { indexOffer: true });
  }

  async getSession(sessionId) {
    return structuredClone(this.#load(sessionId, false)?.session ?? null);
  }

  async listAvailable({ surface, endpointId = null, learnerIds = [] }) {
    if (!nonEmpty(surface)
        || (endpointId !== null && !nonEmpty(endpointId))
        || !Array.isArray(learnerIds)
        || learnerIds.some((learnerId) => !nonEmpty(learnerId))
        || (endpointId === null && learnerIds.length === 0)) {
      throw new Error('Remediation source surface and endpoint or learners are required');
    }
    const learners = new Set(learnerIds);
    const ids = this.#loadIndex().index.sessionIds;
    return ids.map((sessionId) => {
      try { return this.#load(sessionId, false)?.session ?? null; }
      catch (error) {
        this.#logger?.warn?.('school.remediation.session-unreadable', { code: error.code });
        return null;
      }
    })
      .filter((session) => session
        && session.source?.surface === surface
        && (endpointId === null || session.source?.endpointId === endpointId)
        && (learners.size === 0 || learners.has(session.learnerId))
        && AVAILABLE.has(session.status))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .map((session) => structuredClone(session));
  }

  async claimAction({
    sessionId, clientSequence, payloadDigest, payload, claimedAt, leaseMs = 45_000,
  }) {
    assertSequence(clientSequence);
    if (!nonEmpty(payloadDigest) || !isCanonicalTimestamp(claimedAt)
        || !Number.isInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 300_000) {
      throw new Error('Remediation action claim metadata is invalid');
    }
    return this.#mutate(sessionId, (record, exists) => {
      if (!exists) return { status: 'missing', session: null };
      const key = String(clientSequence);
      const current = record.actions[key];
      if (current) {
        if (current.payloadDigest !== payloadDigest) {
          return { status: 'conflict', session: structuredClone(record.session), action: structuredClone(current) };
        }
        if (current.status === 'complete') {
          return {
            status: 'duplicate', session: structuredClone(record.session),
            action: structuredClone(current), response: structuredClone(current.response),
          };
        }
        if (current.status === 'processing'
            && new Date(current.leaseExpiresAt).valueOf() > new Date(claimedAt).valueOf()) {
          return { status: 'busy', session: structuredClone(record.session), action: structuredClone(current) };
        }
        current.status = 'processing';
        current.claimedAt = claimedAt;
        current.leaseExpiresAt = addMilliseconds(claimedAt, leaseMs);
        current.attempts += 1;
        delete current.lastError;
        return { status: 'resume', session: structuredClone(record.session), action: structuredClone(current) };
      }
      if (clientSequence !== record.session.nextClientSequence) {
        return { status: 'out_of_order', session: structuredClone(record.session) };
      }
      record.actions[key] = {
        clientSequence, payloadDigest, payload: structuredClone(payload),
        status: 'processing', attempts: 1, claimedAt,
        leaseExpiresAt: addMilliseconds(claimedAt, leaseMs),
      };
      return { status: 'new', session: structuredClone(record.session), action: structuredClone(record.actions[key]) };
    });
  }

  async completeAction({ sessionId, clientSequence, payloadDigest, session, response, completedAt }) {
    assertSequence(clientSequence);
    if (!isCanonicalTimestamp(completedAt)) throw new Error('Remediation action completion time is invalid');
    return this.#mutate(sessionId, (record, exists) => {
      if (!exists) throw invariant('Remediation session disappeared during action', 'REMEDIATION_SESSION_MISSING');
      const action = record.actions[String(clientSequence)];
      if (!action || action.payloadDigest !== payloadDigest) {
        throw invariant('Remediation action completion does not match its claim', 'REMEDIATION_ACTION_CLAIM_MISMATCH');
      }
      if (action.status === 'complete') return structuredClone(action.response);
      if (action.status !== 'processing') {
        throw invariant('Remediation action is not processing', 'REMEDIATION_ACTION_NOT_PROCESSING');
      }
      if (session?.sessionId !== sessionId || session.nextClientSequence !== clientSequence + 1) {
        throw invariant('Remediation action produced an invalid next session', 'INVALID_REMEDIATION_NEXT_SESSION');
      }
      record.session = structuredClone(session);
      action.status = 'complete';
      action.completedAt = completedAt;
      action.response = structuredClone(response);
      delete action.leaseExpiresAt;
      return structuredClone(response);
    });
  }

  async failAction({ sessionId, clientSequence, payloadDigest, failedAt, error }) {
    assertSequence(clientSequence);
    if (!isCanonicalTimestamp(failedAt)) throw new Error('Remediation action failure time is invalid');
    return this.#mutate(sessionId, (record, exists) => {
      if (!exists) return null;
      const action = record.actions[String(clientSequence)];
      if (!action || action.payloadDigest !== payloadDigest || action.status === 'complete') return null;
      action.status = 'retryable';
      action.failedAt = failedAt;
      action.leaseExpiresAt = failedAt;
      action.lastError = boundedError(error);
      return structuredClone(action);
    });
  }

  async #mutate(sessionId, mutation, { indexOffer = false } = {}) {
    assertSafeId(sessionId);
    const operation = this.#writeChain.then(() => {
      const loaded = this.#load(sessionId, false);
      const exists = Boolean(loaded);
      const record = loaded ?? { schema: RECORD_SCHEMA, sessionId, session: null, actions: {} };
      const result = mutation(record, exists);
      // Check the index before creating an offer. A retry can finish an
      // interrupted index save without rewriting the existing session.
      const { index, rebuilt } = indexOffer ? this.#loadIndex({ forUpdate: true }) : {};
      if (record.session && !(indexOffer && exists)) {
        this.#io.save(this.#path(sessionId), record, { noRefs: true, preserveMode: true });
      }
      const unlisted = index && !index.sessionIds.includes(sessionId);
      if (rebuilt || unlisted) {
        if (unlisted) index.sessionIds.push(sessionId);
        index.sessionIds.sort();
        this.#io.save(this.#indexPath(), index, { noRefs: true, preserveMode: true });
      }
      return result;
    });
    this.#writeChain = operation.catch(() => {});
    return operation;
  }

  #load(sessionId, required = true) {
    assertSafeId(sessionId);
    const loaded = this.#io.load(this.#path(sessionId));
    if (loaded === null) {
      if (required) throw invariant(`Remediation session '${sessionId}' was not found`, 'REMEDIATION_SESSION_MISSING');
      return null;
    }
    if (loaded?.schema !== RECORD_SCHEMA || loaded.sessionId !== sessionId
        || !mapping(loaded.session) || loaded.session.sessionId !== sessionId || !mapping(loaded.actions)
        || !isCanonicalTimestamp(loaded.session.createdAt) || !nonEmpty(loaded.session.learnerId)) {
      throw invariant('Remediation session record is invalid', 'INVALID_REMEDIATION_SESSION_RECORD');
    }
    return loaded;
  }

  #indexPath() { return path.join(this.#directory, '_index.yml'); }

  #loadIndex({ forUpdate = false } = {}) {
    const file = this.#indexPath();
    let index;
    try { index = this.#io.load(file); }
    catch (error) {
      if (forUpdate && !['YAML_MALFORMED', 'YAML_WRONG_SHAPE'].includes(error.code)) throw error;
    }
    if (index?.schema !== undefined && index.schema !== INDEX_SCHEMA) {
      throw invariant('Invalid remediation session index', 'INVALID_REMEDIATION_SESSION_INDEX');
    }
    if (Array.isArray(index?.sessionIds) && index.sessionIds.every(id => typeof id === 'string' && SAFE_ID.test(id))) {
      return { index: { schema: INDEX_SCHEMA, ...index } };
    }
    const damaged = index !== null;
    // An injected store has no corresponding on-disk directory to inspect.
    if (this.#io.load !== loadRecord) {
      if (damaged) throw invariant('Invalid remediation session index', 'INVALID_REMEDIATION_SESSION_INDEX');
      return { index: { schema: INDEX_SCHEMA, sessionIds: [] } };
    }
    const sessionIds = readSchoolRecord('remediation index', () => recoverIndex(file, { damaged, forUpdate }));
    if (damaged || sessionIds.length) {
      this.#logger?.warn?.('school.remediation.index-recovered', { count: sessionIds.length, forUpdate });
    }
    return { index: { schema: INDEX_SCHEMA, sessionIds }, rebuilt: true };
  }

  #path(sessionId) { return path.join(this.#directory, `${sessionId}.yml`); }
}

function assertSafeId(value) { if (!SAFE_ID.test(value || '')) throw new Error('Remediation sessionId is unsafe'); }
function assertSequence(value) { if (!Number.isSafeInteger(value) || value < 0) throw new Error('Remediation clientSequence is invalid'); }
function nonEmpty(value) { return typeof value === 'string' && value.length > 0; }
function isCanonicalTimestamp(value) {
  if (typeof value !== 'string') return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString() === value;
}
function addMilliseconds(value, milliseconds) { return new Date(new Date(value).valueOf() + milliseconds).toISOString(); }
function boundedError(value) { return String(value?.message ?? value ?? 'unknown').replace(/[\r\n]+/g, ' ').slice(0, 240); }
function invariant(message, code) { return new DomainInvariantError(message, { code }); }

export default YamlRemediationSessionRepository;
