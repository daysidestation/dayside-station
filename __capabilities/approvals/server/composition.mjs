/**
 * Approvals composition: the only place that builds this owner's adapters and
 * wires them into its use cases, routes, action handler and tick. What other
 * owners provide (the State Gates ingress bound to the `approvals` principal and
 * its policy reads, the notification service and push dismissal, device trust's
 * challenges and keys, the device file, profiles, household config and paths,
 * the event bus, a repeating timer) is injected by the backend's composition root.
 *
 * Reference: __docs/reference/state-gates/approvals.md
 *
 * @module approvals/composition
 */
import { RaiseApprovalRequest } from './application/usecases/RaiseApprovalRequest.mjs';
import { DecideApprovalRequest } from './application/usecases/DecideApprovalRequest.mjs';
import { WithdrawApprovalRequest } from './application/usecases/WithdrawApprovalRequest.mjs';
import { EscalateApprovalRequests } from './application/usecases/EscalateApprovalRequests.mjs';
import { ExpireApprovalRequests } from './application/usecases/ExpireApprovalRequests.mjs';
import { PublishDailyBaselines } from './application/usecases/PublishDailyBaselines.mjs';
import { GetApprovalRequest, ListActiveGrants } from './application/usecases/GetApprovalRequest.mjs';
import { ApprovalRequest, assertRequestState } from './domain/ApprovalRequest.mjs';
import { ApprovalSteps } from './application/services/ApprovalSteps.mjs';
import { RequestLocks } from './application/services/RequestLocks.mjs';
import {
  YamlApprovalStore, YamlApprovalAuditLog, YamlApprovalConfig, NotificationServiceApprovalNotifier,
  StateGatesGrantPublisher, ApprovalActionHandler, SystemClock, InjectedApproverDirectory,
  DeviceTrustProofChallenges, RandomRequestIds,
} from './adapters/index.mjs';
import { createApprovalsRouter } from './api/approvals.mjs';

/** Escalation, expiry and the day's baseline run on this tick. */
export const APPROVALS_TICK_MS = 30_000;

/**
 * @param {Object} deps
 * @param {{observe: (assertion: Object) => Promise<unknown>, getGates: () => Promise<Object>, getEntitlements: () => Promise<Object>}} deps.stateGates
 * @param {{send: (intent: Object) => Promise<Object[]>, dismiss: (input: {username: string, tag: string}) => unknown}} deps.notifications
 * @param {(topic: string, payload: Object) => unknown} deps.broadcast
 * @param {{issueChallenge: Function, hasActiveKey: Function}} deps.deviceTrust
 * @param {(userId: string) => string[]} deps.devicesOwnedBy - devices.yml `owner:`
 * @param {(userId: string) => string|null} [deps.displayName]
 * @param {() => Object|null} deps.readConfig - state-gates/approvals.yml
 * @param {() => string[]} deps.users
 * @param {() => string[]} deps.devices
 * @param {Object<string, Function>} [deps.handoffs] - by entitlement: where a `grant: handoff` type's grant goes,
 *   `({requestId, typeId, subjectId, deviceId, validUntil, approver: {userId, deviceId, keyId, biometric}}) => {ok, reason?}`
 * @param {() => string} [deps.requestsPath] - household/state/approvals/requests, without extension
 * @param {() => string} [deps.historyDir] - household/history/approvals
 * @param {() => string|null} deps.timezone
 * @param {(ms: number, task: () => void) => () => void} [deps.scheduleEvery]
 * @param {() => number} [deps.now]
 * @param {Object} [deps.adapters] - replacements (tests): {store, audit}
 * @param {Object} [deps.logger]
 */
export function createApprovalsModule({
  stateGates, notifications, broadcast, deviceTrust, devicesOwnedBy, displayName = () => null,
  readConfig, users, devices, requestsPath = null, historyDir = null, timezone,
  scheduleEvery = null, now = () => Date.now(), adapters = {}, handoffs = {}, logger = console,
}) {
  const moduleLogger = logger.child?.({ module: 'approvals' }) ?? logger;
  const clock = new SystemClock({ now, timezone });
  const store = adapters.store ?? (requestsPath ? new YamlApprovalStore({ basePath: requestsPath, nowMs: now }) : null);
  const audit = adapters.audit ?? (historyDir ? new YamlApprovalAuditLog({ directory: historyDir, timezone: () => clock.timezone() }) : null);
  if (!store || !audit) throw new TypeError('createApprovalsModule requires requestsPath and historyDir');
  const config = new YamlApprovalConfig({ readConfig, users, devices, logger: moduleLogger });
  const notifier = new NotificationServiceApprovalNotifier({
    send: notifications.send, dismiss: notifications.dismiss, broadcast, logger: moduleLogger,
  });
  const grants = new StateGatesGrantPublisher({
    observe: stateGates.observe, getGates: stateGates.getGates, getEntitlements: stateGates.getEntitlements, logger: moduleLogger,
  });
  const directory = new InjectedApproverDirectory({ devicesOwnedBy, hasActiveKey: deviceTrust.hasActiveKey, displayName });
  const challenges = new DeviceTrustProofChallenges({ issueChallenge: deviceTrust.issueChallenge, logger: moduleLogger });
  const ids = new RandomRequestIds();
  const locks = new RequestLocks();

  const steps = new ApprovalSteps({ store, config, notifier, grants, directory, challenges, audit, clock, handoffs, logger: moduleLogger });
  const raise = new RaiseApprovalRequest({ store, config, grants, ids, steps, locks, logger: moduleLogger });
  const decide = new DecideApprovalRequest({ store, config, steps, locks });
  const withdraw = new WithdrawApprovalRequest({ store, config, steps, locks });
  const escalate = new EscalateApprovalRequests({ store, config, steps, locks, logger: moduleLogger });
  const expire = new ExpireApprovalRequests({ store, config, steps, locks, logger: moduleLogger });
  const baselines = new PublishDailyBaselines({ store, config, grants, steps, logger: moduleLogger });
  const get = new GetApprovalRequest({ store, directory });
  const listGrants = new ListActiveGrants({ store, config, clock });

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await expire.execute();
      await escalate.execute();
      await baselines.execute();
    } catch (error) {
      moduleLogger.error?.('approvals.tick-failed', { error: error.message });
    } finally {
      running = false;
    }
  };
  let cancelTick = null;

  return {
    router: createApprovalsRouter({ raise, get, grants: listGrants }),
    /** Register with the notification action door. */
    actionHandler: new ApprovalActionHandler({ decide }),
    raise: (input) => raise.execute(input),
    /** The requesting device takes an open request back (cards dismissed, never granted). */
    withdraw: (input) => withdraw.execute(input),
    status: async (requestId) => (await store.get(requestId))?.status ?? null,
    canAskBiometricSubject: ({ typeId, entitlement, deviceId, subjectId }) => {
      try {
        const type = config.current().types.get(typeId);
        return Boolean(type?.selfApproval && type.handoff && type.entitlement === entitlement
          && type.tier === 'high' && type.onExpiry === 'deny'
          && type.requesters.includes(deviceId) && type.subjects.includes(subjectId));
      } catch { return false; }
    },
    /** Whether the household's approvals config defines this request type now. */
    hasType: (typeId) => {
      try { return config.current().types.has(typeId); } catch { return false; }
    },
    tick,
    /** The stored requests as a state machine, for a synthetic installation's harness. */
    requestStates: {
      read: requestId => store.get(requestId),
      check: (requestId, record) => assertRequestState({ ...record, id: requestId }, config.current().types.get(record?.typeId)),
      write: (requestId, record) => store.save(ApprovalRequest.restore({ ...record, id: requestId })),
    },
    /**
     * At boot: the day's baselines, every open card again (their nonces did not
     * survive the restart), expiries that came due while down, then the tick.
     */
    async start() {
      try {
        await expire.execute();
        await baselines.execute({ force: true });
        await escalate.execute({ resend: true });
      } catch (error) {
        moduleLogger.error?.('approvals.start-failed', { error: error.message });
      }
      if (scheduleEvery && !cancelTick) cancelTick = scheduleEvery(APPROVALS_TICK_MS, () => tick());
    },
    stop() {
      cancelTick?.();
      cancelTick = null;
    },
  };
}

export default createApprovalsModule;
