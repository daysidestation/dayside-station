/**
 * Whether an occurrence has a launch being started (the agenda's ILaunchActivity reads this,
 * S8): a launch of its items is reserved and not yet stale. A started launch has come back from
 * its item type, so a date never waits on a game in progress; a stale reservation never holds it.
 */
import { RESERVATION_TTL_MS } from '../../../domain/launch/launchPolicy.mjs';

export class LaunchActivity {
  constructor({ repository, clock = () => new Date() }) {
    if (!repository) throw new Error('LaunchActivity requires a launch repository');
    Object.assign(this, { repository, clock });
  }

  async isBeingLaunched({ occurrenceKey }) {
    if (typeof occurrenceKey !== 'string' || !occurrenceKey) return false;
    const now = this.clock();
    return (await this.repository.withOccurrence(occurrenceKey)).some((launch) => launch.state === 'reserved' && !launch.isStale(now, RESERVATION_TTL_MS));
  }
}
