/**
 * Device trust composition: the only place that builds this owner's adapters and
 * wires them into its use cases and routes. What the backend owns (the device
 * file, the inbox token check, household config, the owner's push) is injected
 * by the backend's composition root.
 *
 * Reference: __docs/reference/device-trust/README.md
 *
 * @module device-trust/composition
 */
import { IssueChallenge } from './application/usecases/IssueChallenge.mjs';
import { EnrollDeviceKey } from './application/usecases/EnrollDeviceKey.mjs';
import { ListDeviceKeys, ConfirmDeviceKey, RevokeDeviceKey, MarkDeviceLost } from './application/usecases/ManageDeviceKeys.mjs';
import { VerifyDeviceProof } from './application/usecases/VerifyDeviceProof.mjs';
import { AuthorizeDeviceCaller } from './application/usecases/AuthorizeDeviceCaller.mjs';
import {
  AndroidKeyAttestationVerifier, NodeEcdsaSignatureVerifier, YamlDeviceKeyStore, InMemoryChallengeStore,
  SystemClock, InjectedDeviceDirectory, HouseholdDeviceTrustPolicySource, NotificationPendingKeyNotifier,
} from './adapters/index.mjs';
import { createDeviceTrustRouter } from './api/device-trust.mjs';

/**
 * @param {Object} deps
 * @param {() => string} [deps.keysPath] - the household key file, without extension
 * @param {(deviceId: string) => string|null} deps.ownerOf - devices.yml `owner:`
 * @param {(deviceId: string, token: string) => true|string} deps.checkDeviceToken - the phone inbox's token check
 * @param {() => Object|null} [deps.readConfig] - the household's device-trust config (allowed_packages, allowed_signers)
 * @param {(push: {title: string, message: string}) => unknown} [deps.sendOwnerPush] - tells the owner a key waits
 * @param {(deviceId: string) => unknown} [deps.endAccess] - ends the sessions and connections of a device marked lost
 * @param {() => number} [deps.now]
 * @param {string[]} [deps.roots] - PEM attestation roots; Google's by default
 * @param {Object} [deps.adapters] - replacements (tests): {keys, challenges, attestation, signatures, clock}
 * @param {Object} [deps.logger]
 */
export function createDeviceTrustModule({
  keysPath = null, ownerOf, checkDeviceToken, readConfig = () => null, sendOwnerPush = null, endAccess = null,
  now = () => Date.now(), roots = undefined, adapters = {}, logger = console,
}) {
  const moduleLogger = logger.child?.({ module: 'device-trust' }) ?? logger;
  const clock = adapters.clock ?? new SystemClock({ now });
  const keys = adapters.keys ?? (keysPath ? new YamlDeviceKeyStore({ basePath: keysPath }) : null);
  if (!keys) throw new TypeError('createDeviceTrustModule requires keysPath');
  const challenges = adapters.challenges ?? new InMemoryChallengeStore({ nowMs: () => clock.nowMs() });
  const attestation = adapters.attestation ?? new AndroidKeyAttestationVerifier(roots ? { roots } : {});
  const signatures = adapters.signatures ?? new NodeEcdsaSignatureVerifier();
  const directory = new InjectedDeviceDirectory({ ownerOf, checkToken: checkDeviceToken });
  const policy = new HouseholdDeviceTrustPolicySource({ readConfig });
  const notifier = sendOwnerPush ? new NotificationPendingKeyNotifier({ send: sendOwnerPush }) : null;

  const issueChallenge = new IssueChallenge({ challenges, clock });
  const enrollKey = new EnrollDeviceKey({
    keys, challenges, attestation, policy, directory, notifier, clock, logger: moduleLogger,
  });
  const listKeys = new ListDeviceKeys({ keys });
  const confirmKey = new ConfirmDeviceKey({ keys, clock, logger: moduleLogger });
  const revokeKey = new RevokeDeviceKey({ keys, clock, logger: moduleLogger });
  const markLost = new MarkDeviceLost({ keys, clock, endAccess, logger: moduleLogger });
  const verifyDeviceProof = new VerifyDeviceProof({ keys, challenges, signatures, directory, clock, logger: moduleLogger });
  const authorizeCaller = new AuthorizeDeviceCaller({ directory, logger: moduleLogger });

  const router = createDeviceTrustRouter({ authorizeCaller, issueChallenge, enrollKey, listKeys, confirmKey, revokeKey, markLost });

  return {
    router,
    /** @type {import('./application/contracts/deviceProof.mjs').IssueProofChallenge} */
    issueChallenge: (input) => issueChallenge.execute(input),
    /** @type {import('./application/contracts/deviceProof.mjs').VerifyProof} */
    verifyProof: (input) => verifyDeviceProof.execute(input),
    /** @type {import('./application/contracts/deviceProof.mjs').HasActiveKey} */
    hasActiveKey: (deviceId, needs = 'device') => listKeys.hasActiveKey(deviceId, needs),
    listKeys: (input) => listKeys.execute(input),
    confirmKey: (input) => confirmKey.execute(input),
    revokeKey: (input) => revokeKey.execute(input),
    /** Whether the household marked this device lost. */
    isLost: (deviceId) => keys.lost(deviceId) !== null,
    markLost: (input) => markLost.execute(input),
  };
}

export default createDeviceTrustModule;
