/** @typedef {import('./application/participants/LaunchPorts.mjs').ILaunchRepository} ILaunchRepository */
/** @typedef {import('./application/participants/LaunchPorts.mjs').ILaunchSource} ILaunchSource */
/** @typedef {import('./application/participants/LaunchPorts.mjs').IItemTypeRegistry} IItemTypeRegistry */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').IParticipantContextProvider} IParticipantContextProvider */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').IParticipantConsumer} IParticipantConsumer */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').IParticipantLaunchStore} IParticipantLaunchStore */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ParticipantConsumerDescriptor} ParticipantConsumerDescriptor */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ParticipantLaunchSnapshot} ParticipantLaunchSnapshot */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ParticipantLaunchResult} ParticipantLaunchResult */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').PreparedParticipantSetup} PreparedParticipantSetup */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').LaunchReceipt} LaunchReceipt */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ParticipantLaunchAccess} ParticipantLaunchAccess */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ReservationInput} ReservationInput */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').SnapshotBuild} SnapshotBuild */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ReservedLaunch} ReservedLaunch */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').RetainedLaunch} RetainedLaunch */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ConsumerRef} ConsumerRef */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ArtifactRef} ArtifactRef */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').VersionedPayload} VersionedPayload */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').RuntimeRef} RuntimeRef */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').SafeReturnTarget} SafeReturnTarget */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ReadyResult} ReadyResult */
/** @typedef {import('./application/participants/ParticipantPorts.mjs').ActionTargetMatcher} ActionTargetMatcher */
/** Register retainedOnly versions for exact historical lookup without new-operation matching. */
export { LAUNCH_ACTIONS } from '../portable/participant-launch.mjs';
export { ItemTypeRegistry } from './application/participants/ItemTypeRegistry.mjs';
export { ParticipantSetupResolver, hashValue } from './application/participants/ParticipantSetupResolver.mjs';
export { LaunchContext } from './application/participants/LaunchContext.mjs';
export { InspectLaunch } from './application/participants/launch/InspectLaunch.mjs';
export { BeginLaunch, launchIdOf } from './application/participants/launch/BeginLaunch.mjs';
export { CompleteLaunch } from './application/participants/launch/CompleteLaunch.mjs';
export { ResumeLaunch } from './application/participants/launch/ResumeLaunch.mjs';
export { ExpireLaunches } from './application/participants/launch/ExpireLaunches.mjs';
export { LaunchActivity } from './application/participants/launch/LaunchActivity.mjs';
export { isLaunchRepository, isLaunchSource } from './application/participants/LaunchPorts.mjs';
export { MemoryLaunchRepository } from './application/participants/launch/MemoryLaunchRepository.mjs';
export { Launch, LAUNCH_STATES } from './domain/launch/Launch.mjs';
export { RESERVATION_TTL_MS, LAUNCH_EXPIRE_INTERVAL_MS, DEFAULT_LAUNCH_RETENTION_MIN_HOURS } from './domain/launch/launchPolicy.mjs';
/** Old names, kept one phase (Phase 9): the consumer registry and the launch service. */
export { ParticipantConsumerRegistry } from './application/participants/ParticipantConsumerRegistry.mjs';
export { ParticipantLaunchService } from './application/participants/ParticipantLaunchService.mjs';

export { createParticipantLaunchesRouter } from './api/participantLaunches.mjs';
