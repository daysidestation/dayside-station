import { PartyGamesParticipantConsumer } from './application/participants/PartyGamesParticipantConsumer.mjs';
export { PartyGamesParticipantConsumer };
// The item-type port a launcher's housekeeping asks: what a manifest that declares no capabilities should declare.
export { createCapabilityItemTypes } from './application/runtime/experienceCapabilities.mjs';
// Where party games keeps the files a launcher's housekeeping may migrate (definitions and manifests).
export { createGameDataFiles } from './application/runtime/gameDataFiles.mjs';

// Composition supplies the existing Gaming application and artifact stores.
export function createPartyGamesParticipantConsumer({ definitions, clueHistory, manifestStore, gamingApplication }) {
  if (!gamingApplication) throw new Error('Gaming application is required');
  // The application's capability reader, so a manifest missing them is warned once per process.
  // The application's rule modules, so a definition's own rules check what it can present.
  return new PartyGamesParticipantConsumer({ definitions, clueHistory, manifestStore, capabilitiesOf: gamingApplication.capabilitiesOf, ruleModuleOf: reference => gamingApplication.ruleModuleOf?.(reference) ?? null, executionPort: {
    createReserved: request => gamingApplication.createReserved(request),
    resume: (sessionId, viewer) => gamingApplication.resumeSession(sessionId, viewer),
    inspect: (sessionId, viewer) => gamingApplication.inspectSession(sessionId, viewer),
  } });
}

/** Resolve a definition and surface through the Gaming owner before declaring participation. */
export function createPartyGamesTargetResolver({ gamingApplication, householdId }) {
  if (!gamingApplication?.getLaunchDescriptor || !householdId) throw new Error('Gaming authority and household are required');
  return async ({ path, viewer }) => {
    if (!viewer?.participant_id || viewer.householdId !== householdId || viewer.role !== 'host') {
      throw Object.assign(new Error('Household host authority required'), {code:'authorization_denied'});
    }
    if (typeof path !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(path)) {
      throw Object.assign(new Error('Invalid Party Games definition'), {code:'invalid_target'});
    }
    const descriptor = await gamingApplication.getLaunchDescriptor(path, {surfaceId:'party-games',authorityMode:'remote'});
    if (descriptor?.definition_id !== path || descriptor.surface?.id !== 'party-games') {
      throw Object.assign(new Error('Party Games target unavailable'), {code:'invalid_target'});
    }
    const target = {kind:'app', appId:'party-games', definitionId:path, surfaceId:'party-games'};
    if (descriptor.participantConsumer?.id === 'party-games' && descriptor.participantConsumer.version === 1) {
      target.participantConsumer = {id:'party-games', version:1};
    }
    return target;
  };
}
