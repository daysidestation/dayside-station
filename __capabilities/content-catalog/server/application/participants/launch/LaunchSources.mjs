/**
 * What every launch use case shares: authorising a launch scope with its source (ILaunchSource)
 * or a direct target, resolving what would launch, the receipts an item type sees, and
 * ItemLaunched. Moved here unchanged from ParticipantLaunchService (Phase 9).
 */
import { LAUNCH_ACTIONS, validateParticipantLaunchRef } from '../../../../portable/participant-launch.mjs';
import { ParticipantSetupResolver, hashValue } from '../ParticipantSetupResolver.mjs';

export const fail = (code, message) => {
  throw Object.assign(new Error(message), { code });
};
export const clone = (value) => structuredClone(value);
export const refOf = (consumer) => ({ id: consumer.id, version: consumer.version });
export const same = (a, b) => hashValue(a) === hashValue(b);

export function validateReady(result, snapshot) {
  if (result?.schema !== 'participant-launch-result/v1' || result.kind !== 'ready' || result.launch_id !== snapshot.launch_id || result.snapshot_hash !== snapshot.snapshot_hash || !same(result.consumer, snapshot.consumer) || !same(result.participant_context, snapshot.participant_context) || !result.output?.schema || !Object.hasOwn(result.output, 'data') || Object.hasOwn(result, 'return_to')) fail('invalid_launch_result', 'Invalid consumer result');
  hashValue(result);
  return result;
}

export function verifySnapshot(snapshot, action) {
  if (!snapshot || snapshot.action !== action) fail('invalid_snapshot', 'Launch scope mismatch');
  const { snapshot_hash, ...value } = snapshot;
  if (hashValue(value) !== snapshot_hash) fail('invalid_snapshot', 'Launch snapshot corrupted');
}

export function safeReturn(value) {
  if (value === undefined) return undefined;
  if (!value || value.kind !== 'content' || typeof value.content_id !== 'string' || /^(?:https?|javascript|data|file|ftp|wss?):/i.test(value.content_id) || !/^[A-Za-z][A-Za-z0-9_-]*:[A-Za-z0-9][A-Za-z0-9_./:-]*$/.test(value.content_id) || value.item_uid !== undefined && (typeof value.item_uid !== 'string' || !value.item_uid) || Object.keys(value).some((k) => !['kind', 'content_id', 'item_uid'].includes(k))) fail('invalid_return_target', 'Invalid return target');
  return clone(value);
}

/** A launch's receipt, as an item type's resume discovery sees it. */
export function receiptOf(launch) {
  const snapshot = launch.snapshot;
  const result = launch.result;
  return {
    launch_id: launch.id, consumer: clone(snapshot.consumer), setup_hash: snapshot.setup_hash, snapshot_hash: snapshot.snapshot_hash,
    ...(result ? { result, ...(result.runtime_ref ? { runtime_ref: clone(result.runtime_ref) } : {}) } : {}),
  };
}

/** A launch's scope as stored: the source's access, reduced to strings. */
export function scopeOf(access) {
  const text = (value) => (typeof value === 'string' && value ? value : null);
  return {
    scopeKey: access.scope_key,
    occurrenceKey: text(access.occurrence_key),
    resumeKey: text(access.resume_key),
    resumeAcross: access.resume_across === true && Boolean(text(access.resume_key)),
  };
}

export class LaunchSources {
  constructor({ registry, providers = [], resolveDirectTarget, logger }) {
    if (!registry || typeof resolveDirectTarget !== 'function' || !logger) throw Error('Registry, direct target resolver and logger required');
    this.registry = registry;
    this.providers = new Map(providers.map((p) => [p.id, p]));
    if (this.providers.size !== providers.length) throw Error('Duplicate provider');
    this.resolveDirectTarget = resolveDirectTarget;
    this.logger = logger;
    this.setupResolver = new ParticipantSetupResolver({ registry });
    this.resumeWarned = new Set();
  }

  async access({ ref, target, action, viewer }, retained = false) {
    if (!LAUNCH_ACTIONS.includes(action) || !!ref === !!target) fail('invalid_participant_launch', 'Exactly one source required');
    if (ref) {
      validateParticipantLaunchRef(ref);
      const provider = this.providers.get(ref.provider);
      if (!provider) fail('provider_unavailable', 'Provider unavailable');
      const access = await provider.authorizeAccess(ref.ref, { viewer, action });
      if (!access || typeof access.scope_key !== 'string' || !access.scope_key) fail('authorization_denied', 'Scope unavailable');
      this.warnResumeNotDurable(provider.id, access);
      return { provider, access };
    }
    const factory = this.registry.retainedDirectAccess({ action, target });
    if (factory) {
      const access = await factory(target, { action, viewer });
      if (!access || typeof access.scope_key !== 'string' || !access.scope_key) fail('authorization_denied', 'Direct scope unavailable');
      return { target, access };
    }
    if (retained) fail('launch_not_found', 'Direct store unavailable');
    const resolved = await this.resolveDirectTarget({ target, action, viewer });
    const consumer = this.registry.resolve({ action, target: resolved });
    if (!consumer) fail('consumer_unavailable', 'Consumer unavailable');
    if (this.registry.directAccess(refOf(consumer))) fail('authorization_denied', 'Direct target declaration mismatch');
    return { target: resolved, consumer, access: null, resolved: true };
  }

  /** Launch records live in the container temp dir: a resume across occurrences does not survive a redeploy (H10). */
  warnResumeNotDurable(providerId, access) {
    if (access.resume_across !== true || typeof access.resume_key !== 'string') return;
    if (this.resumeWarned.has(access.resume_key)) return;
    this.resumeWarned.add(access.resume_key);
    this.logger.warn?.('participant.launch.resume_not_durable', { provider: providerId, reason: 'launch records are lost on redeploy' });
  }

  async prepare(input, access, { validateReturn = false } = {}) {
    const source = access.provider ? await access.provider.resolve(input.ref.ref, { viewer: input.viewer }) : { action: input.action, target: access.resolved ? access.target : await this.resolveDirectTarget({ target: access.target, action: input.action, viewer: input.viewer }) };
    if (source.action !== input.action) fail('invalid_participant_launch', 'Action mismatch');
    const returnTo = validateReturn ? safeReturn(source.returnTo) : undefined;
    if (source.plain === true) {
      // A plain row (one no item type takes participants for) passes its target through to the
      // surface's ordinary action. A source cannot call a row plain to skip its participants.
      if (!access.provider || this.registry.resolve({ action: input.action, target: source.target })) fail('invalid_participant_launch', 'This item takes participants');
      return { source, participantContext: null, prepared: null, setupHash: null, consumer: null, plain: true, returnTo };
    }
    const setup = await this.setupResolver.resolve({ resolvedSource: source, viewer: input.viewer });
    return { source, ...setup, returnTo };
  }

  /**
   * ItemLaunched, told to the launch's source (a plain row passing through, or a launch that
   * started). Never awaited: a launch never waits on its source, and a source that fails to
   * record it never fails the launch.
   */
  itemLaunched(access, input) {
    const provider = access.provider;
    if (!input.ref || typeof provider?.itemLaunched !== 'function') return;
    Promise.resolve()
      .then(() => provider.itemLaunched(input.ref.ref))
      .catch((error) => this.logger.warn?.('participant.launch.item_launched_failed', { provider: provider.id, code: error?.code ?? null }));
  }

  /**
   * The receipts an item type may offer back (newest first): this scope's started and completed
   * launches, and, when the source resumes across occurrences, the same item's from other ones.
   */
  async receipts(repository, scope) {
    const own = await repository.inScope(scope.scopeKey);
    const across = scope.resumeAcross ? (await repository.withResumeKey(scope.resumeKey)).filter((l) => l.scopeKey !== scope.scopeKey) : [];
    return [...own, ...across].filter((launch) => launch.hasResult)
      .sort((a, b) => b.reservedAt - a.reservedAt || b.attempt - a.attempt)
      .map(receiptOf);
  }

  async findChoices(receipts, viewer, participantIds = null) {
    const groups = new Map();
    for (const receipt of receipts) {
      const key = JSON.stringify(receipt.consumer);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(receipt);
    }
    const choices = [];
    for (const group of groups.values()) {
      const consumer = this.registry.get(group[0].consumer);
      if (!consumer?.findResumable) continue;
      const available = await consumer.findResumable({ receipts: group, viewer, participantIds });
      const ids = new Set(group.map((receipt) => receipt.launch_id));
      if (!Array.isArray(available) || available.some((choice) => !ids.has(choice.launch_id))) {
        fail('invalid_launch_result', 'Invalid resumable choices');
      }
      choices.push(...available);
    }
    return choices;
  }

  async describe({ target, action, viewer }) {
    if (!LAUNCH_ACTIONS.includes(action) || !target || typeof target !== 'object' || Array.isArray(target)) fail('invalid_participant_launch', 'Action and target required');
    const resolved = await this.resolveDirectTarget({ target, action, viewer });
    return this.registry.describe({ action, target: resolved });
  }
}

export { hashValue };
