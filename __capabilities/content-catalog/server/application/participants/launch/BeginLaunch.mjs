/**
 * BeginLaunch(requestId): launch one item through its item type (C2, F1b).
 *
 * Under the scope's lane (one item and action of one occurrence):
 *   1. stale reservations expire, and are never reused;
 *   2. a request id seen before returns its launch: a started one as it is (idempotent), a
 *      reserved one is begun again on the same launch id (ItemLauncher.begin is idempotent per
 *      launch id), and a failed or expired one gives way to a new attempt;
 *   3. an `open` tap shares a started launch with an equal payload digest only if it arrived
 *      while that launch was being begun (a second device); a later re-tap goes through the
 *      item type's resume check (`resume_available`), else reserves a new attempt;
 *   4. any error after the reserve writes the launch `failed` here, before it is rethrown, so the
 *      next tap begins a new attempt.
 * ItemLaunched is told to the source when a launch starts (and when a plain row passes through).
 */
import { Launch } from '../../../domain/launch/Launch.mjs';
import { RESERVATION_TTL_MS } from '../../../domain/launch/launchPolicy.mjs';
import { validateParticipantLaunchRef } from '../../../../portable/participant-launch.mjs';
import {
  clone, fail, hashValue, refOf, safeReturn, scopeOf, validateReady, verifySnapshot,
} from './LaunchSources.mjs';

const SOURCE_LABEL = (value) => typeof value === 'string' && value.trim() && value.length <= 120 && !/[\u0000-\u001f\u007f]/.test(value);
const METADATA_KEYS = ['schema', 'source_ref', 'return_to', 'source_label'];

/**
 * A launch's id: `(occurrence, item, action, attempt)` plus the attempt's random execution key,
 * so a store wiped by a redeploy never mints an id again: a stale tab's completion for the old
 * launch finds nothing instead of completing the new game.
 */
export function launchIdOf(scopeKey, attempt, executionKey) {
  return `la_${hashValue([scopeKey, attempt, executionKey]).slice(0, 40)}`;
}

/** 32 random bytes as hex, from the platform's Web Crypto (an execution key is unguessable, not derived). */
function randomExecutionKey() {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class BeginLaunch {
  constructor({ sources, repository, clock = () => new Date(), newExecutionKey = randomExecutionKey }) {
    if (!sources || !repository) throw new Error('BeginLaunch dependencies required');
    Object.assign(this, { sources, repository, clock, newExecutionKey, logger: sources.logger });
  }

  async execute(input) {
    if (typeof input.requestId !== 'string' || !input.requestId.trim() || !['open', 'new'].includes(input.intent)) fail('invalid_request', 'Request ID and intent required');
    const access = await this.sources.access(input);
    if (!access.access) {
      const value = await this.sources.prepare(input, access);
      if (value.participantContext) fail('launch_store_unavailable', 'Direct launch store required');
      return { schema: 'participant-launch-result/v1', kind: 'passthrough', action: input.action, target: clone(access.target) };
    }
    const scope = scopeOf(access.access);
    const request = {
      token: hashValue({ request: input.requestId }),
      digest: hashValue({ ref: input.ref ?? null, target: input.target ?? null, action: input.action, intent: input.intent, expectedSetupHash: input.expectedSetupHash ?? null }),
    };
    // When the tap arrived, before it waited for the scope: a tap that arrived while a launch was being begun shares it.
    const arrivedAt = this.clock();
    return this.repository.withScope(scope.scopeKey, () => this.admit({ input, access, scope, request, arrivedAt }));
  }

  async admit({ input, access, scope, request, arrivedAt }) {
    const now = this.clock();
    const launches = await this.repository.inScope(scope.scopeKey);
    for (const launch of launches) {
      if (!launch.isStale(now, RESERVATION_TTL_MS)) continue;
      launch.expire({ now });
      await this.repository.save(launch);
      this.logger.info?.('participant.launch.expired', { launchId: launch.id, attempt: launch.attempt, reason: 'stale_reservation' });
    }
    // Admitted requests are looked up before any live policy or preparation.
    const mapped = [...launches].reverse().find((launch) => launch.requestDigest(request.token) !== undefined);
    if (mapped) {
      if (mapped.requestDigest(request.token) !== request.digest) fail('idempotency_conflict', 'Request reused');
      if (mapped.hasResult) return this.ready(mapped);
      if (mapped.state === 'reserved') return this.run(mapped, { access, input, fresh: true });
      // failed or expired: this request begins a new attempt (F1b).
    }

    const value = await this.sources.prepare(input, access, { validateReturn: true });
    if (!value.participantContext) {
      this.sources.itemLaunched(access, input);
      return { schema: 'participant-launch-result/v1', kind: 'passthrough', action: input.action, target: clone(value.source.target) };
    }
    if ((value.prepared.confirmation === 'required' && !input.expectedSetupHash) || (input.expectedSetupHash && input.expectedSetupHash !== value.setupHash)) fail('setup_conflict', 'Setup changed or confirmation required');
    const returnTo = value.returnTo;
    // A launch that could never be read back is refused before anything is written (F1b).
    access.access.verify_return_to?.(returnTo);
    const payloadDigest = hashValue({ consumer: refOf(value.consumer), setup_hash: value.setupHash });

    if (input.intent === 'open') {
      const reusable = [...launches].reverse().find((launch) => launch.isReusableFor({ payloadDigest, arrivedAt }));
      if (reusable) {
        reusable.addRequest(request);
        await this.repository.save(reusable);
        return this.ready(reusable);
      }
      const receipts = await this.sources.receipts(this.repository, scope);
      const choices = await this.sources.findChoices(receipts, input.viewer, value.participantContext.participants.map((p) => p.participant_id));
      if (choices.length) return { schema: 'participant-launch-result/v1', kind: 'resume_available', consumer: refOf(value.consumer), current_setup_hash: value.setupHash, choices };
    }

    const provenance = this.provenance({ input, value, returnTo });
    const frozen = hashValue(value.prepared);
    await value.consumer.retainPrepared?.({ prepared: value.prepared, viewer: input.viewer });
    if (hashValue(value.prepared) !== frozen) fail('prepared_artifact_unavailable', 'Retention changed setup');

    const attempt = launches.reduce((max, launch) => Math.max(max, launch.attempt), 0) + 1;
    const executionKey = this.newExecutionKey();
    const id = launchIdOf(scope.scopeKey, attempt, executionKey);
    const base = { schema: 'participant-launch-snapshot/v1', consumer: refOf(value.consumer), action: input.action, target: clone(value.source.target), participant_context: clone(value.participantContext), prepared: clone(value.prepared), setup_hash: value.setupHash, launch_id: id };
    const snapshot = { ...base, snapshot_hash: hashValue(base) };
    const launch = Launch.reserve({
      id, scopeKey: scope.scopeKey, occurrenceKey: scope.occurrenceKey, resumeKey: scope.resumeKey,
      sourceRef: input.ref ? { provider: input.ref.provider, ref: input.ref.ref } : null,
      attempt, request, payloadDigest, snapshot, provenance, executionKey, now,
    });
    await this.repository.save(launch);
    return this.run(launch, { access, input, fresh: true });
  }

  provenance({ input, value, returnTo }) {
    const providerProvenance = value.source.provenance ?? {};
    if (typeof providerProvenance !== 'object' || Array.isArray(providerProvenance)) fail('invalid_provenance', 'Invalid provider provenance');
    const provenance = clone(providerProvenance);
    delete provenance.return_to;
    delete provenance.execution_metadata;
    if (returnTo) provenance.return_to = returnTo;
    const sourceLabel = value.source.sourceLabel;
    if (sourceLabel !== undefined && !SOURCE_LABEL(sourceLabel)) fail('invalid_provenance', 'Invalid source label');
    if (input.ref) provenance.execution_metadata = { schema: 'participant-execution-metadata/v1', source_ref: clone(input.ref), ...(returnTo ? { return_to: clone(returnTo) } : {}), ...(sourceLabel !== undefined ? { source_label: sourceLabel } : {}) };
    // Provider evidence must be serialisable before it is kept.
    hashValue(provenance);
    return provenance;
  }

  /** ItemLauncher.begin for a reserved launch; it starts, or it is written failed. */
  async run(launch, { access, input, fresh }) {
    try {
      const snapshot = launch.snapshot;
      verifySnapshot(snapshot, input.action);
      const consumer = this.sources.registry.get(snapshot.consumer);
      if (!consumer) fail('consumer_version_unavailable', 'Retained consumer unavailable');
      const executionMetadata = this.executionMetadata(launch);
      const result = await consumer.begin({ snapshot, executionKey: launch.executionKey, ...(executionMetadata ? { executionMetadata } : {}), viewer: input.viewer });
      validateReady(result, snapshot);
      launch.start({ result, now: this.clock() });
      await this.repository.save(launch);
    } catch (error) {
      await this.failed(launch, error);
      throw error;
    }
    if (fresh) this.sources.itemLaunched(access, input);
    return this.ready(launch);
  }

  async failed(launch, error) {
    try {
      if (launch.state === 'reserved') {
        launch.fail({ code: error?.code, now: this.clock() });
        await this.repository.save(launch);
      }
    } catch (writeError) {
      this.logger.error?.('participant.launch.fail_unwritten', { launchId: launch.id, code: writeError?.code ?? null });
    }
    this.logger.warn?.('participant.launch.failed', { launchId: launch.id, attempt: launch.attempt, code: error?.code ?? null });
  }

  executionMetadata(launch) {
    const metadata = launch.provenance?.execution_metadata;
    if (!metadata) return null;
    if (metadata.schema !== 'participant-execution-metadata/v1' || Object.keys(metadata).some((k) => !METADATA_KEYS.includes(k))) fail('invalid_provenance', 'Invalid execution metadata');
    validateParticipantLaunchRef(metadata.source_ref);
    if (metadata.source_label !== undefined && !SOURCE_LABEL(metadata.source_label)) fail('invalid_provenance', 'Invalid source label');
    const snapshot = launch.snapshot;
    if (hashValue(safeReturn(metadata.return_to) ?? null) !== hashValue(safeReturn(launch.provenance.return_to) ?? null) || metadata.source_ref.provider !== snapshot.participant_context?.scope?.provider) fail('invalid_provenance', 'Execution metadata does not match retained launch');
    return clone(metadata);
  }

  /** A started launch's ready result, with its return target. */
  ready(launch) {
    const result = launch.result;
    const snapshot = launch.snapshot;
    const returnTo = safeReturn(launch.provenance?.return_to);
    // The scope names the launch's source (for an agenda, its ledger spelling), so logs can compare deploys.
    const scope = snapshot.participant_context?.scope;
    this.logger.info?.('participant.launch.ready', { launchId: launch.id, consumer: snapshot.consumer.id, ...(scope ? { scopeProvider: scope.provider, scopeId: scope.id } : {}) });
    return { ...result, ...(returnTo ? { return_to: returnTo } : {}) };
  }
}
