/**
 * CompleteLaunch(launchId, result): the host surface reports that a started launch's item ended
 * (the item experience's onComplete, H2). It completes once: a second report changes nothing.
 *
 * An unknown launch is answered, not refused: launch records live in the container temp dir, so
 * a game that began before a redeploy reports its end to a launch the new container never saw.
 */
export class CompleteLaunch {
  constructor({ repository, clock = () => new Date(), logger = console }) {
    if (!repository) throw new Error('CompleteLaunch dependencies required');
    Object.assign(this, { repository, clock, logger });
  }

  async execute({ launchId, result = null }) {
    const found = await this.repository.get(launchId);
    if (!found) {
      this.logger.info?.('participant.launch.complete_unknown', { launchId });
      return { completed: false, reason: 'launch_not_found' };
    }
    return this.repository.withScope(found.scopeKey, async () => {
      const launch = await this.repository.get(launchId);
      if (!launch) return { completed: false, reason: 'launch_not_found' };
      if (launch.state === 'completed') return { completed: false, reason: 'already_completed' };
      if (launch.state !== 'started') {
        this.logger.warn?.('participant.launch.complete_refused', { launchId, state: launch.state });
        return { completed: false, reason: 'not_started' };
      }
      launch.complete({ outcome: result, now: this.clock() });
      await this.repository.save(launch);
      this.logger.info?.('participant.launch.completed', { launchId });
      return { completed: true };
    });
  }
}
