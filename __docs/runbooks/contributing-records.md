# Change a stored record safely

Start at [Record](../reference/core/governance.md#record). Use this procedure when
an update can change a person's work, a receipt, a decision about what to do next
or a history needed after a restart. Work with synthetic fixtures in a temporary
directory. Keep household files, logs and secrets out of fixtures and reports.

## Follow a save through a restart

For example, a new field on a monthly charge affects the
[cost writer](../../__backend/src/1_adapters/cost/YamlCostDatastore.mjs),
[its contract](../../__backend/src/1_adapters/cost/YamlCostDatastore.record.yml)
and [its tests](../../__backend/src/1_adapters/cost/YamlCostDatastore.test.mjs).

1. Find every route, background job, CLI and repair tool that can write that file.
   Trace the ID, month, path and stored format. Record who owns each field. Check
   what happens if an older client sends a document without the new field.
2. Decide which read result permits creation. An absent month can be new. A failed
   read, a blank file, a wrong shape, a dangling link or conflicting extensions
   require recovery. Preserve the source, surface a useful error and stop before
   any action that depends on a reliable prior value.
3. Load the latest document for the mutation. Update the charge by its stable ID.
   Preserve other charges, fields outside the editor's vocabulary and permissions.
   An omitted optional field can mean an intentional deletion. Test that separately.
4. Publish the replacement atomically and update in-memory state after persistence.
   Identify writers that run in separate processes. Atomic replacement alone cannot
   prevent both from reading the same revision and losing the first update.
5. Reopen the result with a fresh reader. Test interruption after each external
   action and before the corresponding receipt. Verify the same retry cannot double
   a charge or reapply a completed action. Document any necessary reconciliation.

## Register the evidence

For a new writer, copy the [cost declaration](../../__backend/src/1_adapters/cost/YamlCostDatastore.record.yml)
beside the implementation using its basename and `.record.yml`. Give it a stable
ID and list its path once in the [index](../../__contracts/records.yml). Explain
compatibility, any migration and how an operator recovers. The two case titles must
name separate tests in the declared file. Each must call the writer and assert an
observable outcome. A useful recovery test injects an I/O failure, checks the old
bytes, restores a verified copy and retries with the same identity.

```sh
npm run test:file -- __backend/src/1_adapters/cost/YamlCostDatastore.test.mjs
npm run governance -- --full
npm run governance:examples
```

The full check compares [recognized writer modules](../reference/core/governance.md#record)
to declarations and tests. The examples command runs the named cases. Trace each
target by hand even if the report is clean. A wrapper, dynamic path, alternate
format or second file written by the same module can go unreported. Test each
writer of the same file.

## Recover before retrying

Pause the affected writer. Keep the original and any backup separate, including their
modes. Compare identities, revisions and completed side effects before choosing a
verified copy. Rehearse the repair on an isolated copy first. Confirm the owner can
read the repaired state and the next operation is safe before resuming.

| Symptom | What to check |
| --- | --- |
| A scheduled job stopped | [Job state](../../__backend/src/1_adapters/scheduling/YamlStateDatastore.record.yml) can recover a missing primary from a valid backup. Reconcile a damaged primary with completed jobs before restoring. Restart the scheduler if initialization failed. |
| A charge or credit is uncertain | Match the original ID and time period against the authoritative receipt. Check both sides of a UTC month boundary. [Piano progress](../../__app_modules/learning/piano/server/adapters/game-platform/DataServicePianoGameRepository.record.yml) has a separate study-day limit. |
| Rules no longer load | Verify the current revision against [archived rates](../../__app_modules/money/economy/server/adapters/persistence/YamlEarnRulesStore.record.yml). Preserve the original effective dates. |
| A screen action or notification may have happened | Compare [ambient ownership](../../__app_modules/household/screens/server/adapters/ambient/YamlAmbientStateStore.record.yml) with the current scene and [kiosk receipts](../../__backend/src/1_adapters/persistence/yaml/YamlKioskLockStore.record.yml) with delivery before restarting. An in-memory retry does not survive a restart. |
| Another spelling or link exists | Identify the active file and preserve both paths before repair. The [YAML writer](../../__backend/src/0_system/utils/FileIO.mjs) refuses to replace a link. The [approval store](../../__capabilities/approvals/server/adapters/YamlApprovalStore.record.yml) keeps a sole `.yaml` or `.yml` and refuses competing histories. |
| A device action ran but its history is missing | Check [NFC event and replay IDs](../../__capabilities/device-dispatch/server/adapters/YamlNfcUsageStore.record.yml). Do not repeat the action to repair its history. |
| A worksheet stopped midway | Compare [scan fingerprints](../../__app_modules/learning/school/server/adapters/documents/YamlHeldCardScanStore.record.yml) with saved attempts and session events before retrying the same review. |
| A saved game will not resume | Check the [server save](../../__app_modules/games/chess/server/adapters/persistence/ChessResumeStore.record.yml) separately from the archive. Pause the player’s saves and verify the [pin command](../../__app_modules/games/chess/cli/chess-resume-pin.cli.record.yml) in dry-run mode first. |
| A song edit or deletion stopped | Preserve the [Composer score, metadata and recovery files](../../__app_modules/learning/piano/server/adapters/persistence/yaml/YamlComposerSongStore.record.yml). Reconcile the pair before letting anyone edit. |
| A service credential update fails | Check the [plain](../../__backend/src/1_adapters/secrets/YamlSecretsProvider.record.yml) or [encrypted](../../__backend/src/1_adapters/secrets/EncryptedYamlSecretsProvider.record.yml) provider and the [integration checklist](./install-integrations.md#confirming-dayside-sees-a-service). Keep the current file private and reconcile conflicting copies before retrying. |
| Station sign-in settings cannot be read | Follow [authentication recovery](./installation.md#recover-authentication-settings). Never copy values into error messages or tickets. |
