/**
 * The launch context (Phase 9): the participant-launch capability generalised, with no second
 * launch context anywhere (C1). Its use cases are InspectLaunch, BeginLaunch(requestId),
 * CompleteLaunch(launchId, result), ResumeLaunch and ExpireLaunches, over one ILaunchRepository,
 * the item types of an IItemTypeRegistry and the ILaunchSources (such as the agenda).
 *
 * The method names (`inspect`, `begin`, `resume`, `describe`, `complete`) are the HTTP routes'.
 */
import { DEFAULT_LAUNCH_RETENTION_MIN_HOURS } from '../../domain/launch/launchPolicy.mjs';
import { isLaunchRepository } from './LaunchPorts.mjs';
import { LaunchSources } from './launch/LaunchSources.mjs';
import { InspectLaunch } from './launch/InspectLaunch.mjs';
import { BeginLaunch } from './launch/BeginLaunch.mjs';
import { ResumeLaunch } from './launch/ResumeLaunch.mjs';
import { CompleteLaunch } from './launch/CompleteLaunch.mjs';
import { ExpireLaunches } from './launch/ExpireLaunches.mjs';
import { LaunchActivity } from './launch/LaunchActivity.mjs';

const HOUR_MS = 60 * 60 * 1000;

export class LaunchContext {
  constructor({
    registry, providers = [], resolveDirectTarget, logger, repository, clock = () => new Date(),
    retentionMinimumMs = DEFAULT_LAUNCH_RETENTION_MIN_HOURS * HOUR_MS, newExecutionKey,
  }) {
    if (!isLaunchRepository(repository)) throw Error('Launch repository required');
    const sources = new LaunchSources({ registry, providers, resolveDirectTarget, logger });
    Object.assign(this, { sources, repository, registry, logger });
    this.inspectLaunch = new InspectLaunch({ sources, repository });
    this.beginLaunch = new BeginLaunch({ sources, repository, clock, ...(newExecutionKey ? { newExecutionKey } : {}) });
    this.resumeLaunch = new ResumeLaunch({ sources, repository });
    this.completeLaunch = new CompleteLaunch({ repository, clock, logger });
    this.expireLaunches = new ExpireLaunches({ sources, repository, clock, retentionMinimumMs, logger });
    this.activity = new LaunchActivity({ repository, clock });
  }

  inspect(input) { return this.inspectLaunch.execute(input); }
  begin(input) { return this.beginLaunch.execute(input); }
  resume(input) { return this.resumeLaunch.execute(input); }
  describe(input) { return this.sources.describe(input); }
  complete({ launchId, result }) { return this.completeLaunch.execute({ launchId, result }); }
  expire() { return this.expireLaunches.execute(); }
}
