import { uuid as newRequestId } from '#system/utils/id.mjs';
import { currentRequestContext, runWithRequestContext } from '#system/runtime/requestContext.mjs';
import { accessEffects } from '#shared/contracts/access.mjs';

const catalogMetadata = new WeakMap();
export function registerCatalogTelemetry(catalog, version, operations) {
  catalogMetadata.set(catalog, { version, operationIds: new Set(operations.map(row => row.operationId)) });
}

export const telemetryModes = Object.freeze(['live', 'simulation']);
export const telemetryReasons = Object.freeze([
  'granted', 'public', 'forbidden', 'unauthenticated', 'invalid_caller', 'foreign_resource',
  'unknown_action', 'unknown_operation', 'unregistered_projection', 'unbound_resource', 'drift',
  'explicit_denial', 'mandatory_denial', 'approval_required', 'strong_sign_in_required',
  'domain_policy_denied', 'device_ineligible', 'stale_revision', 'policy_adapter_unavailable', 'store_unreadable',
  'household_runtime_unavailable', 'audit_failed', 'effect_failed', 'effect_refused', 'conditional', 'other',
]);
export const telemetryOutcomes = Object.freeze(['decided', 'completed', 'simulated', 'refused', 'failed']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const bounded = (value, values, fallback) => values.includes(value) ? value : fallback;
const revision = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const duration = value => Number.isFinite(value) && value >= 0 ? Math.round(value) : null;

export function refusalForStatus(status) {
  if (status === 428) return { effect: 'challenge', reason: 'approval_required' };
  if (status === 401) return { effect: 'deny', reason: 'unauthenticated' };
  if (status >= 400 && status < 500) return { effect: 'deny', reason: 'forbidden' };
  if (status >= 500) return { effect: 'unavailable', reason: 'policy_adapter_unavailable' };
  return null;
}

function failure(error, prior) {
  if (error?.accessDecision) return error.accessDecision;
  if (error?.code === 'stale_revision') return { effect: 'deny', reason: 'stale_revision' };
  if (['store_unreadable', 'policy_adapter_unavailable', 'household_runtime_unavailable'].includes(error?.code)) {
    return { effect: 'unavailable', reason: error.code };
  }
  return { effect: 'unavailable', reason: prior?.effect === 'allow' ? 'effect_failed' : 'policy_adapter_unavailable' };
}

/** All logger fields are derived from trusted context, catalog metadata or bounded values. */
export class AccessTelemetry {
  constructor({ logger, catalog, monotonicClock = () => performance.now() }) {
    Object.assign(this, { logger, catalog, monotonicClock });
  }

  now() {
    try {
      const value = this.monotonicClock();
      return Number.isFinite(value) ? value : NaN;
    } catch { return NaN; }
  }

  observeDecision({ requestId, operationId, mode, effect, reason, policyRevision, durationMs, outcome }) {
    const metadata = catalogMetadata.get(this.catalog);
    const observedOutcome = bounded(outcome, telemetryOutcomes, 'failed');
    const data = {
      requestId: typeof requestId === 'string' && uuid.test(requestId) ? requestId : null,
      operationId: metadata?.operationIds.has(operationId) ? operationId : null,
      mode: bounded(mode, telemetryModes, 'live'),
      effect: bounded(effect, accessEffects, 'unavailable'),
      reason: bounded(reason, telemetryReasons, 'other'),
      policyRevision: revision(policyRevision),
      catalogVersion: metadata?.version ?? null,
      durationMs: duration(durationMs),
      outcome: observedOutcome,
    };
    try {
      currentRequestContext()?.markIAMObserved?.();
      const logged = this.logger?.info?.(observedOutcome === 'decided' ? 'iam.decision' : 'iam.outcome', data);
      if (logged?.then) Promise.resolve(logged).catch(() => {});
    } catch { /* Diagnostic failures must never change access or effects. */ }
  }

  start({ operationId = null, mode = 'live', elapsedMs = null } = {}) {
    const context = currentRequestContext();
    const requestId = context?.requestId ?? newRequestId();
    const started = this.now();
    let decision;
    const emit = (value, outcome) => {
      context?.markIAMObserved?.();
      const reached = mode === 'live' ? context?.notedOperation?.() : null;
      this.observeDecision({ requestId, operationId: operationId ?? reached, mode, effect: value.effect, reason: value.reason,
        policyRevision: value.policyRevision, outcome, durationMs: elapsedMs ?? this.now() - started });
    };
    const record = value => {
      if (decision) return;
      decision = value;
      emit(decision, 'decided');
    };
    const finish = (value = decision ?? { effect: 'allow', reason: 'public' }) => {
      record(value);
      emit({ ...value, policyRevision: value.policyRevision ?? decision?.policyRevision },
        value.effect === 'allow' ? (mode === 'simulation' ? 'simulated' : 'completed')
          : value.effect === 'unavailable' ? 'failed' : 'refused');
    };
    return {
      record, finish,
      async run(fn, resultDecision = () => undefined) {
        const execute = async () => {
          try {
            const result = await fn();
            let outcome;
            try { outcome = resultDecision(result); } catch { /* diagnostic only */ }
            finish(outcome);
            return result;
          } catch (error) {
            finish(failure(error, decision));
            throw error;
          }
        };
        if (currentRequestContext()?.requestId) return execute();
        return runWithRequestContext({ ...currentRequestContext(), requestId }, execute);
      },
    };
  }
}

/** Existing trigger event names can be joined using the ingress ID alone. */
export function correlateTriggerLogger(logger) {
  const wrap = target => {
    const log = invoke => {
      const candidate = currentRequestContext()?.requestId;
      const requestId = typeof candidate === 'string' && uuid.test(candidate) ? candidate : null;
      try {
        const logged = invoke({ requestId });
        if (logged?.then) Promise.resolve(logged).catch(() => {});
      } catch { /* diagnostic only */ }
    };
    return {
      ...target,
      ...Object.fromEntries(['debug', 'info', 'warn', 'error', 'sampled'].map(level => [
        level, event => log(data => target[level]?.(event, data)),
      ])),
      log: (level, event) => log(data => target.log?.(level, event, data)),
      ...(target.child ? { child: () => wrap(target) } : {}),
    };
  };
  return wrap(logger);
}
