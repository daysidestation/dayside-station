import { getUnlockService } from './application/unlockService.mjs';
/** Installed composition entry; owner implementations stay private. */
export { createFitnessIdentityRuntime } from './composition/identity-runtime.mjs';

// The reader may be assembled before the fitness gateway starts.
export function requestFitnessUnlock(...args) {
  return getUnlockService()?.requestUnlock(...args);
}
