const homeSinkNames = ['history', 'credits', 'uploads'];
const sameSet = (left, right) => left.length === right.length && left.every(value => right.includes(value));

async function rejectsWith(operation, code) {
  try { await operation(); } catch (error) { return error.code === code; }
  return false;
}

/** Walk a disposable, synthetic-only fixture through the recording services. */
export async function runSyntheticRecordingScenario({ mode, home, demo, equipment } = {}) {
  if (mode !== 'synthetic' || home?.mode !== mode || demo?.mode !== mode || equipment?.mode !== mode
    || !home.instanceId || !demo.scope?.instanceId || home.instanceId === demo.scope.instanceId) {
    throw new Error('Independent synthetic recording stations required');
  }

  const { scope } = demo;
  const { receiverIds, screenId, controllerId } = equipment.selection;
  const assertions = {};
  let runtime = demo.runtime;
  let phase = 'showcase';

  async function review(takeId) {
    const ref = { generation: scope.generation, takeId };
    const { programId, ...equipmentSelection } = equipment.selection;
    const report = await demo.reviewPresentation({ ...ref, programId });
    if (report.ready !== true || report.participantId !== 'popeye' || report.generation !== ref.generation
      || report.takeId !== takeId || report.programId !== programId || !report.confirmation?.reportDigest) {
      throw new Error('Synthetic Popeye presentation unavailable');
    }
    return {
      ref,
      selection: { action: 'reserve-recording', participantId: 'popeye', ...equipmentSelection, ...ref, programId,
        presentationConfirmation: { affirmed: true, assetIds: [], reportDigest: report.confirmation.reportDigest } },
    };
  }

  async function attach(ref, checkWrongTarget = false) {
    const target = { instanceId: scope.instanceId, screenId };
    const { displayToken, controllerToken } = await runtime.bindRecordingDisplay(scope, { ...ref, screenId, controllerId });
    if (checkWrongTarget) {
      assertions.wrongScreenRejected = await rejectsWith(
        () => runtime.attachRecordingDisplay(displayToken, { ...target, screenId: 'fixture-other-screen' }), 'DISPLAY_REQUEST_DENIED',
      );
    }
    const { sessionToken } = await runtime.attachRecordingDisplay(displayToken, target);
    const identity = { ...ref, ...target };
    return {
      read: () => runtime.readRecordingDisplay(sessionToken, identity),
      detach: () => runtime.detachRecordingDisplay(sessionToken, identity),
      play: () => runtime.submitRecordingControl(controllerToken, { ...identity, controllerId, sequence: 1, action: 'play' }),
    };
  }

  async function handback(take, operatorConfirmed) {
    return runtime.handbackToHome(scope, {
      generation: take.ref.generation, grantId: take.grant.id, receivers: receiverIds, operatorConfirmed,
    });
  }

  async function exerciseInterruption(takeId, interrupt) {
    const take = await review(takeId);
    take.grant = await runtime.beginTake(scope, take.selection);
    const receipt = await runtime.acquireRecordingSources(scope, take.ref);
    await runtime.armRecording(scope, take.ref, receipt);
    const display = await attach(take.ref);
    await runtime.startBoundRecording(scope, take.ref);
    const accepted = await equipment.sendSelected();
    const before = await display.read();
    await interrupt(display);
    const after = await runtime.recordingHandbackStatus(scope);
    const neutral = await rejectsWith(display.read, 'DISPLAY_REQUEST_DENIED');
    const dropped = await equipment.sendSelected();
    const oldSampleDenied = await equipment.replayLastSample() === false;
    const returned = await handback(take, true);
    return { returned, closed: accepted === 2 && Number.isFinite(before.metrics?.bpm) && Number.isFinite(before.metrics?.rpm)
      && after.state === 'interrupted' && neutral && dropped === 0 && oldSampleDenied };
  }

  try {
    const original = await demo.readShowcase();
    const artifactsBefore = await demo.inspectArtifacts();
    const homeArtifactsBefore = await home.inspectArtifacts();
    const homeBefore = home.counts().selected;
    const initialSinks = home.sideEffects();

    phase = 'presentation';
    const take = await review('fixture-take-1');
    assertions.popeyeShowcaseVerified = original.participant === 'popeye' && original.verified === true;
    assertions.additionalReceiverRequired = await rejectsWith(
      () => runtime.beginTake(scope, { ...take.selection, receiverIds: receiverIds.filter(id => id !== equipment.extraReceiverId) }),
      'INCOMPLETE_MAPPING',
    );
    take.grant = await runtime.beginTake(scope, take.selection);
    assertions.overlapRejected = await rejectsWith(
      () => demo.openRuntime().beginTake(scope, { ...take.selection, takeId: 'fixture-overlap' }), 'SOURCE_RESERVED',
    );

    phase = 'acquisition';
    const fenceChecks = [];
    const stopWatching = equipment.observeStops(async () => {
      const accepted = await equipment.sendSelected();
      fenceChecks.push(accepted === 0 && home.counts().selected === homeBefore);
    });
    let acquisition;
    try { acquisition = await runtime.acquireRecordingSources(scope, take.ref); }
    finally { stopWatching(); }
    const routes = take.grant.routes.reduce((sum, route) => sum + route.receiverIds.length, 0);
    assertions.everyReceiverStopped = sameSet(receiverIds, acquisition.stoppedReceivers)
      && acquisition.blockedSources.length === 0 && acquisition.stops.length === routes;
    assertions.acquisitionFencedBeforeReceiverStop = fenceChecks.length === routes && fenceChecks.every(Boolean);
    await runtime.armRecording(scope, take.ref, acquisition);
    const display = await attach(take.ref, true);
    const armed = await display.read();
    assertions.armedDisplayNeutral = !armed.program && !armed.metrics && (await equipment.sendSelected()) === 0;

    phase = 'fanout';
    const active = await runtime.startBoundRecording(scope, take.ref);
    await display.play();
    const wrongTarget = await equipment.probeWrongTarget();
    const staleSample = await equipment.probeStaleSample();
    const readings = [wrongTarget, staleSample].filter(probe => probe.controlAccepted).length;
    const state = await display.read();
    const expected = equipment.expectedMetrics;
    assertions.selectedMetricsOnlyOnTake = readings === 2 && active.participantId === 'popeye'
      && state.playback === 'playing' && state.metrics?.bpm === expected.bpm && state.metrics?.rpm === expected.rpm;
    assertions.takeAliasesRedacted = equipment.projectionIsRedacted(active);
    assertions.wrongTargetRejected = wrongTarget.rejected && wrongTarget.controlAccepted;
    assertions.staleEventRejected = staleSample.rejected && staleSample.controlAccepted;
    assertions.sampleProbeControlsAccepted = readings === 2;
    await equipment.sendUnrelated();
    assertions.unrelatedSourceContinued = home.counts().unrelated === 1 && home.counts().selected === homeBefore;
    assertions.retakesBlockedWhileRecording = await rejectsWith(demo.restoreShowcase, 'TAKE_ACTIVE');
    const early = await handback(take, true);
    assertions.activeHandbackRejected = early.restored === false;

    phase = 'handback';
    await equipment.holdSelectedSample();
    const ended = await runtime.endTake(scope, { ...take.ref, grantId: take.grant.id, reason: 'operator-ended' });
    const neutral = await rejectsWith(display.read, 'DISPLAY_REQUEST_DENIED');
    assertions.endNeutralizedDisplay = ended.sessionStatus === 'ended' && neutral;
    const unconfirmed = await handback(take, false);
    assertions.manualConfirmationRequired = unconfirmed.restored === false && (await equipment.sendSelected()) === 0
      && home.counts().selected === homeBefore;
    const returned = await handback(take, true);
    assertions.manualHandbackDiscardedPending = returned.restored === true && returned.homeSessionFresh === true
      && sameSet(receiverIds, returned.quietReceivers) && returned.discardedEvents === 1;

    phase = 'partial acquisition';
    const partial = await review('fixture-take-2');
    partial.grant = await runtime.beginTake(scope, partial.selection);
    equipment.rejectNextExtraStop();
    const acquisitionFailed = await rejectsWith(() => runtime.acquireRecordingSources(scope, partial.ref), 'ACQUISITION_BLOCKED');
    const blocked = await runtime.recordingHandbackStatus(scope);
    assertions.partialAcquisitionFailedClosed = acquisitionFailed && blocked.state === 'interrupted'
      && (await equipment.sendSelected()) === 0 && home.counts().selected === homeBefore
      && (await handback(partial, true)).restored === true;

    phase = 'interruption';
    const lost = await exerciseInterruption('fixture-take-3', display => display.detach());
    assertions.interruptionFailedClosed = lost.closed && lost.returned.restored === true;

    phase = 'restart';
    let replayPreviousHomeInputs;
    const restart = await exerciseInterruption('fixture-take-4', async () => {
      replayPreviousHomeInputs = equipment.capturePreviousHomeInputs();
      runtime = await demo.restartRuntime();
      await runtime.recoverAfterRestart(scope.instanceId);
    });
    assertions.restartFailedClosed = restart.closed && restart.returned.restored === true;
    await equipment.sendUnrelated();
    const beforeReplay = home.counts().selected;
    const previousHomeInputs = await replayPreviousHomeInputs();
    const { selected: homeAfter, unrelated } = home.counts();
    const sinksAtHandback = home.sideEffects();
    assertions.previousHomeInputRejected = previousHomeInputs === routes && homeAfter === beforeReplay;
    assertions.homeSelectedStayedEmpty = homeBefore === 0 && homeAfter === 0;
    assertions.unrelatedSourceSurvivedInterruption = unrelated === 2;
    assertions.homeSideEffectsUnchanged = await home.inspectArtifacts() === homeArtifactsBefore;

    phase = 'restore';
    const afterTake = await demo.inspectArtifacts();
    const reset = await demo.restoreShowcase();
    const restored = await demo.readShowcase();
    assertions.showcaseRestored = reset.generation !== scope.generation && restored.verified === true
      && restored.fingerprint === original.fingerprint;
    assertions.reusableArtifactsUnchanged = artifactsBefore === afterTake && afterTake === await demo.inspectArtifacts();
    assertions.freshHomeSessionStarted = await equipment.verifyFreshHomeInput(restart.returned.homeSessionId);
    const finalSinks = home.sideEffects();
    const homeSinks = Object.fromEntries(homeSinkNames.map(name => [name, {
      selectedBefore: initialSinks[name].selected,
      selectedAfter: sinksAtHandback[name].selected,
      unrelated: sinksAtHandback[name].unrelated - initialSinks[name].unrelated,
      fresh: finalSinks[name].selected - sinksAtHandback[name].selected,
    }]));
    assertions.homeSinksIsolated = Object.values(homeSinks).every(sink =>
      sink.selectedBefore === 0 && sink.selectedAfter === 0 && sink.unrelated === unrelated);
    assertions.freshHomeSinksObserved = Object.values(homeSinks).every(sink => sink.fresh === readings);

    return { assertions, homeBefore, homeAfter, demoTake: { participant: 'popeye', readings },
      fixtures: ['fixture-1', 'fixture-2'], counts: { receivers: acquisition.stoppedReceivers.length,
        sourceStops: acquisition.stops.length, unrelated, discarded: returned.discardedEvents, previousHomeInputs, homeSinks }, redacted: true };
  } catch {
    throw new Error(`Synthetic recording scenario stopped during ${phase}`);
  }
}
