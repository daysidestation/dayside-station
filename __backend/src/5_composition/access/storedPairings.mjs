import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { createPairings } from '#apps/auth/ownedDevice.mjs';

/** The pairings as they are stored now, whichever process changed them. */
export const storedPairings = ({ dataService, householdIds, logger }) => createPairings({
  repository: new YamlServiceCredentialStore({ dataService, householdIds, logger }), secrets: new NodeServiceCredentialSecrets(),
});
