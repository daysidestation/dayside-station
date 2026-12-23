# Supervised recording readiness

Run the synthetic exercise in a disposable checkout with dependencies installed.
Leave physical equipment disconnected.

```sh
DAYLIGHT_RECORDING_ISOLATION_PROOF=1 npm run test:file -- RecordingIsolationScenario.test.mjs recordingRehearsalGate.test.mjs
```

Use the emitted JSON object from a successful run on the candidate as
`proof` for `evaluateRehearsalGate({ proof, operatorChecks })` in
`__app_modules/wellness/recording/server/application/recordingRehearsalGate.mjs`.
The evaluator compares the complete receipt, including all 30 assertions. It
cannot authenticate the source of a copied receipt. Witness the run.

Record each key below as boolean true only after the operator confirms it.
An unknown answer blocks readiness.

- [ ] **receiver-inventory** — Account for every receiver of the selected strap and cadence sensor, including secondary receivers. Each must acknowledge isolation.
- [ ] **home-idle** — Confirm no home workout is using any selected equipment.
- [ ] **device-confirmation** — Confirm the strap, bike, garage display and controller belong to this take only. Leave unrelated sources on home.
- [ ] **screen-check** — Identify the single Popeye screen and controller. Expect a neutral display before and after the take.
- [ ] **visible-readings** — Agree to check that only the intended participant and fresh heart rate and cadence appear, with no private identifiers or selected readings on home.
- [ ] **abort-plan** — Stop on ambiguous routing, a missing acknowledgement, unexpected home reading, stale display or disconnect. Neutralize the screen, keep inputs fenced and require manual recovery even after restart.
- [ ] **handback-plan** — End the take, discard pending samples, confirm each receiver returned and explicitly start a fresh home session. Never mirror, replay or automatically resume.

A ready decision starts nothing. Obtain separate operator authorization for
the specific physical rehearsal. Repeat the checks before starting and stop
immediately if a confirmation ceases to hold.

Retain only the candidate revision, pass count, aggregate receiver and sink
counts, decision and missing keys. Omit identifiers, measurement values,
screenshots and raw event logs.
