import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

const sevenDays = 7 * 86_400_000;
const observationCloseoutMs = 5 * 60_000;
const digest = /^[a-f0-9]{64}$/;
const reject = (code, details) => Object.assign(new ApplicationError('Household access cutover unavailable', { code }), { details });
const identifiers = values => Array.isArray(values) ? [...new Set(values.filter(isAccessIdentifier))].sort() : [];
const hostName = /^[a-z0-9.:[\]-]+$/i;
const validHost = value => typeof value === 'string' && value.length <= 255 && hostName.test(value);

function readiness(snapshot, surface, now) {
  const blockers = [];
  const add = (code, id) => blockers.push({ code, ...(id && { id }) });
  const { observation } = snapshot;
  if (!observation?.complete || !Number.isSafeInteger(observation.since) || !Number.isSafeInteger(observation.until)
      || observation.until > now || observation.until - observation.since < sevenDays || observation.until < now - observationCloseoutMs) {
    add('observation_incomplete');
  }
  if (snapshot.ownerReady !== true) add('owner_enrollment_required');
  if (snapshot.runtimeReady !== true) add('runtime_unavailable');
  if (snapshot.surfaceCoverage?.ok !== true) add('surface_coverage_incomplete');
  if (surface.requiresDrain && snapshot.activeSessions !== 0) add('active_sessions_remaining');
  if (!digest.test(snapshot.sourceDigest ?? '')) add('source_digest_required');
  for (const field of ['unmappedHosts', 'unprovisioned', 'conflicts']) {
    if (!Array.isArray(snapshot[field])) add('evidence_required', field);
  }
  if (snapshot.unmappedHosts?.length) add('unmapped_hosts');
  if (snapshot.unprovisioned?.length) add('credentials_unprovisioned');
  if (snapshot.conflicts?.length) add('membership_conflicts');
  const decisions = {};
  for (const id of surface.decisions) {
    const record = snapshot.decisions?.[id];
    const configuredChoices = surface.choices?.[id];
    if (!isAccessIdentifier(record?.choice) || record.choice === 'pending' || (configuredChoices && !configuredChoices.includes(record.choice))
        || !Number.isSafeInteger(record.revision) || record.revision < 1) {
      add('owner_decision_required', id);
    } else {
      decisions[id] = { choice: record.choice, revision: record.revision };
    }
  }
  const requireRehearsal = id => {
    const rehearsal = snapshot.rehearsals?.[id];
    if (rehearsal?.passed !== true || rehearsal.sourceDigest !== snapshot.sourceDigest) add('rehearsal_required', id);
  };
  for (const id of surface.rehearsals) requireRehearsal(id);
  if (surface.factorRehearsal && decisions['second-factor']?.choice === 'required') requireRehearsal(surface.factorRehearsal);
  return { blockers, decisions };
}

export class AccessCutover {
  constructor({ store, clock, householdExists, surfaces, readinessFor, confirmSnapshot, recordAccessEvent }) {
    Object.assign(this, { store, clock, householdExists, surfaces, readinessFor, confirmSnapshot, recordAccessEvent });
  }

  #select({ householdId, surfaceId }) {
    const surface = isAccessIdentifier(surfaceId) && Object.hasOwn(this.surfaces, surfaceId) ? this.surfaces[surfaceId] : null;
    if (!isAccessIdentifier(householdId) || !surface || !this.householdExists(householdId)) throw reject('foreign_resource');
    return surface;
  }

  mode(householdId, surfaceId) {
    this.#select({ householdId, surfaceId });
    return this.store.read(householdId).history.findLast(entry => entry.surfaceId === surfaceId)?.mode ?? null;
  }

  async #preview({ householdId, surfaceId }) {
    const surface = this.#select({ householdId, surfaceId });
    const { history, revision } = this.store.read(householdId);
    const snapshot = await this.readinessFor(householdId, surfaceId) ?? {};
    const { blockers, decisions } = readiness(snapshot, surface, this.clock());
    const report = {
      householdId, surfaceId, revision, mode: history.findLast(entry => entry.surfaceId === surfaceId)?.mode ?? 'observe',
      ready: blockers.length === 0, blockers, decisions, productionWrites: 0, affected: identifiers(surface.affected),
      sourceDigest: digest.test(snapshot.sourceDigest ?? '') ? snapshot.sourceDigest : null,
      ownerReady: snapshot.ownerReady === true, conflicts: identifiers(snapshot.conflicts),
      activeSessions: Number.isSafeInteger(snapshot.activeSessions) && snapshot.activeSessions >= 0 ? snapshot.activeSessions : null,
      unmappedHosts: Array.isArray(snapshot.unmappedHosts) ? [...new Set(snapshot.unmappedHosts.filter(validHost))].sort() : [],
      unprovisioned: Array.isArray(snapshot.unprovisioned) ? snapshot.unprovisioned.filter(row => isAccessIdentifier(row?.kind) && isAccessIdentifier(row.id))
        .map(({ kind, id }) => ({ kind, id })) : [],
      compatibility: { effects: identifiers(snapshot.compatibility?.effects), refused: identifiers(snapshot.compatibility?.refused) },
    };
    return { report, snapshot };
  }

  async preview(input) {
    return (await this.#preview(input)).report;
  }

  async activate({ householdId, surfaceId, expectedRevision, sourceDigest }, assertCurrent = () => {}) {
    const { report, snapshot } = await this.#preview({ householdId, surfaceId });
    if (!Number.isSafeInteger(expectedRevision) || report.revision !== expectedRevision || report.sourceDigest !== sourceDigest) {
      throw reject('stale_revision');
    }
    if (!report.ready) throw reject('cutover_not_ready', report.blockers);
    await assertCurrent();
    this.confirmSnapshot?.(report, snapshot);
    return this.#record({ householdId, surfaceId, expectedRevision, mode: 'enforce', sourceDigest,
      affected: report.affected, decisions: report.decisions });
  }

  rollback({ householdId, surfaceId, expectedRevision }) {
    const surface = this.#select({ householdId, surfaceId });
    const roster = this.store.read(householdId);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== roster.revision) throw reject('stale_revision');
    const current = roster.history.findLast(entry => entry.surfaceId === surfaceId);
    if (current?.mode !== 'enforce') throw reject('cutover_not_ready');
    return this.#record({ householdId, surfaceId, expectedRevision, mode: 'closed', sourceDigest: current.sourceDigest,
      affected: identifiers(surface.affected), decisions: current.decisions });
  }

  #record({ householdId, expectedRevision, ...change }) {
    const next = { ...change, at: this.clock(), revision: expectedRevision + 1 };
    this.store.append(householdId, expectedRevision, next);
    this.recordAccessEvent?.(householdId, { change: next.mode === 'closed' ? 'cutover.rolled_back' : 'cutover.activated',
      targetIds: [next.surfaceId], revision: next.revision });
    return { householdId, ...next };
  }
}

// The revision pins evaluator versions and supported operations, never mutable grants.
function validOperations(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.every(isAccessIdentifier) && new Set(ids).size === ids.length;
}

export function releaseSnapshot({ capture, baseline, candidate }) {
  if (capture?.ready !== true || typeof capture.build !== 'string' || !digest.test(capture.build)
      || !['missing', 'duplicates', 'opaque'].every(key => Array.isArray(capture[key]) && !capture[key].length)
      || ![baseline, candidate].every(validOperations)) throw reject('cutover_not_ready');
  return { schema: 'dayside-iam/v1', build: capture.build, baseline, candidate };
}

export function verifiedRelease({ enabled, revision, snapshot, runningBuild }) {
  if (typeof enabled !== 'boolean' || !snapshot || snapshot.revision !== revision
      || typeof revision !== 'string' || !digest.test(revision)
      || snapshot.build !== runningBuild || typeof snapshot.build !== 'string' || !digest.test(snapshot.build)
      || !validOperations(snapshot.baseline) || !validOperations(snapshot.candidate)
      || snapshot.schema !== 'dayside-iam/v1') return false;
  return true;
}

export function selectPolicy({ enabled, operation, revision, snapshot, runningBuild }) {
  if (!verifiedRelease({ enabled, revision, snapshot, runningBuild })) return null;
  const evaluator = enabled ? 'candidate' : 'baseline';
  return snapshot[evaluator].includes(operation) ? { evaluator, revision } : null;
}
