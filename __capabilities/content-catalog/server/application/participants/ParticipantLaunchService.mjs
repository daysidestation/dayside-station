/**
 * Old name of the launch context, kept one phase (Phase 9 renames it into InspectLaunch,
 * BeginLaunch, CompleteLaunch, ResumeLaunch and ExpireLaunches; see LaunchContext.mjs).
 * With no repository it keeps launches in memory: the installed server always passes one.
 * @deprecated use LaunchContext
 */
import { LaunchContext } from './LaunchContext.mjs';
import { MemoryLaunchRepository } from './launch/MemoryLaunchRepository.mjs';

class ParticipantLaunchService extends LaunchContext {
  constructor({ repository = new MemoryLaunchRepository(), ...rest }) {
    super({ ...rest, repository });
  }
}

export { ParticipantLaunchService };
