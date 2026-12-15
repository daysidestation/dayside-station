/**
 * ResumeLaunch: re-attach to a started launch's runtime (the `resume` of `inspect → resume | new`).
 * The launch must be in the caller's scope, or, when its source resumes across occurrences, carry
 * the same item's resume key (H10: resume is by series and item).
 */
import { fail, receiptOf, safeReturn, scopeOf, validateReady, verifySnapshot } from './LaunchSources.mjs';

export class ResumeLaunch {
  constructor({ sources, repository }) {
    if (!sources || !repository) throw new Error('ResumeLaunch dependencies required');
    Object.assign(this, { sources, repository });
  }

  async execute(input) {
    if (typeof input.launchId !== 'string' || !input.launchId) fail('invalid_request', 'Launch ID required');
    const access = await this.sources.access(input, true);
    const scope = scopeOf(access.access);
    const launch = await this.repository.get(input.launchId);
    const inScope = launch && (launch.scopeKey === scope.scopeKey || (scope.resumeAcross && launch.resumeKey === scope.resumeKey));
    if (!inScope) fail('launch_not_found', 'Launch unavailable');
    const snapshot = launch.snapshot;
    verifySnapshot(snapshot, input.action);
    if (!launch.hasResult) fail('runtime_unavailable', 'Launch is not attached');
    const consumer = this.sources.registry.get(snapshot.consumer);
    if (!consumer || typeof consumer.resume !== 'function') fail('consumer_version_unavailable', 'Retained consumer unavailable');
    const result = await consumer.resume({ snapshot, receipt: receiptOf(launch), viewer: input.viewer });
    validateReady(result, snapshot);
    const returnTo = safeReturn(launch.provenance?.return_to);
    return { ...structuredClone(result), ...(returnTo ? { return_to: returnTo } : {}) };
  }
}
