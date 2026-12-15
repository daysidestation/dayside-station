/**
 * ExpireLaunches: the launch context's cleanup (C2, H10). Stale reservations become `expired`;
 * launches past their retention are removed. Retention asks each launch's source about its
 * occurrence (ILaunchSource.launchLifetime); a source that cannot tell keeps the launch for the
 * configured minimum after its last activity. Never throws for one launch: it is logged and kept.
 */
import { RESERVATION_TTL_MS } from '../../../domain/launch/launchPolicy.mjs';
import { launchExpiredBy } from '../../../domain/launch/launchRetention.mjs';

export class ExpireLaunches {
  constructor({ sources, repository, clock = () => new Date(), retentionMinimumMs, logger = console }) {
    if (!sources || !repository || !Number.isFinite(retentionMinimumMs) || retentionMinimumMs < 0) throw new Error('ExpireLaunches dependencies required');
    Object.assign(this, { sources, repository, clock, retentionMinimumMs, logger });
  }

  async execute() {
    const now = this.clock();
    const expired = [];
    const removed = [];
    const lifetimes = new Map();
    for (const listed of await this.repository.all()) {
      try {
        await this.repository.withScope(listed.scopeKey, async () => {
          const launch = await this.repository.get(listed.id);
          if (!launch) return;
          if (launch.isStale(now, RESERVATION_TTL_MS)) {
            launch.expire({ now });
            await this.repository.save(launch);
            expired.push(launch.id);
            this.logger.info?.('participant.launch.expired', { launchId: launch.id, attempt: launch.attempt, reason: 'stale_reservation' });
          }
          const lifetime = await this.lifetimeOf(launch, lifetimes);
          if (lifetime === undefined) return;
          if (lifetime?.resumeAcrossOccurrences === true && launch.resumeKey) {
            this.sources.warnResumeNotDurable(launch.sourceRef?.provider ?? 'direct', { resume_across: true, resume_key: launch.resumeKey });
          }
          if (!launchExpiredBy({ launch, lifetime, minimumMs: this.retentionMinimumMs, now })) return;
          await this.repository.remove(launch.id);
          removed.push(launch.id);
          this.logger.info?.('participant.launch.removed', { launchId: launch.id, state: launch.state });
        });
      } catch (error) {
        this.logger.warn?.('participant.launch.expire_failed', { launchId: listed.id, code: error?.code ?? null, message: error?.message });
      }
    }
    if (expired.length || removed.length) this.logger.info?.('participant.launch.expire_pass', { expired: expired.length, removed: removed.length });
    return { expired, removed };
  }

  /** The source's lifetime for a launch: null when it cannot tell, undefined when asking failed (keep the launch). */
  async lifetimeOf(launch, cache) {
    const sourceRef = launch.sourceRef;
    const provider = sourceRef ? this.sources.providers.get(sourceRef.provider) : null;
    if (!provider || typeof provider.launchLifetime !== 'function') return null;
    const key = `${sourceRef.provider}\u0000${sourceRef.ref}`;
    if (!cache.has(key)) {
      cache.set(key, Promise.resolve().then(() => provider.launchLifetime(sourceRef.ref)).then((value) => value ?? null, (error) => {
        this.logger.warn?.('participant.launch.lifetime_unavailable', { provider: sourceRef.provider, code: error?.code ?? null });
        return undefined;
      }));
    }
    return cache.get(key);
  }
}
