/** The relay as a deployment uses it. Household code reaches a relay only through RelayLink. */
export { allowPairing, createRelayCore, memoryStore } from './RelayCore.mjs';
export { startReferenceRelay } from './referenceRelay.mjs';
export { relaySigner } from './hosting.mjs';
export { fileStore } from './container/fileStore.mjs';
