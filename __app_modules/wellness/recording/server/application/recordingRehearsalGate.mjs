import { isDeepStrictEqual } from 'node:util';

// Pin the complete synthetic scenario. A changed proof requires a fresh review.
const sink = { selectedBefore: 0, selectedAfter: 0, unrelated: 2, fresh: 2 };
const expected = {
  assertions: {
    acquisitionFencedBeforeReceiverStop: true,
    activeHandbackRejected: true,
    additionalReceiverRequired: true,
    armedDisplayNeutral: true,
    endNeutralizedDisplay: true,
    everyReceiverStopped: true,
    freshHomeSessionStarted: true,
    freshHomeSinksObserved: true,
    homeSelectedStayedEmpty: true,
    homeSideEffectsUnchanged: true,
    homeSinksIsolated: true,
    interruptionFailedClosed: true,
    manualConfirmationRequired: true,
    manualHandbackDiscardedPending: true,
    overlapRejected: true,
    partialAcquisitionFailedClosed: true,
    popeyeShowcaseVerified: true,
    previousHomeInputRejected: true,
    restartFailedClosed: true,
    retakesBlockedWhileRecording: true,
    reusableArtifactsUnchanged: true,
    sampleProbeControlsAccepted: true,
    selectedMetricsOnlyOnTake: true,
    showcaseRestored: true,
    staleEventRejected: true,
    takeAliasesRedacted: true,
    unrelatedSourceContinued: true,
    unrelatedSourceSurvivedInterruption: true,
    wrongScreenRejected: true,
    wrongTargetRejected: true,
  },
  homeBefore: 0, homeAfter: 0, redacted: true,
  demoTake: { participant: 'popeye', readings: 2 },
  fixtures: ['fixture-1', 'fixture-2'],
  counts: {
    receivers: 3, sourceStops: 3, unrelated: 2, discarded: 1, previousHomeInputs: 3,
    homeSinks: { history: sink, credits: sink, uploads: sink },
  },
};

const checks = [
  'receiver-inventory', 'home-idle', 'device-confirmation', 'screen-check',
  'visible-readings', 'abort-plan', 'handback-plan',
];

export function evaluateRehearsalGate({ proof, operatorChecks } = {}) {
  const missing = isDeepStrictEqual(proof, expected) ? [] : ['synthetic-proof'];
  for (const check of checks) {
    if (operatorChecks?.[check] !== true || !Object.hasOwn(operatorChecks, check)) missing.push(check);
  }
  return { ready: missing.length === 0, missing };
}
