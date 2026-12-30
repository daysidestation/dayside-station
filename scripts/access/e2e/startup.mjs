import { installedBuild } from '../../../__backend/src/1_adapters/auth/InstalledBuild.mjs';
import { checkoutRevision } from '../preflight/provenance.mjs';

export const installationIdentity = () => ({ revision: checkoutRevision(), build: installedBuild() });

// Never include the private state or any of its fields in an error.
export function verifyInstallation({ revision, build }, current = installationIdentity()) {
  if (!revision || revision !== current.revision || !build || build !== current.build) {
    throw Error('Disposable server revision or build changed. Restart the installation.');
  }
  return { revision, build };
}
