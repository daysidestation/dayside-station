# Fresh provisioning and recovery

Use this checklist offline on a separately authorized representative device for each family. Hardware trials and rollout require separate approvals. Stop before any reset until backups, independent bootstrap access and a recovery image have been verified. A passing evidence check grants no permission to deploy.

## Prepare off-device

1. Export a read-only snapshot of the authoritative inventory into the private deployment ledger. Preserve every Station logical ID, physical identifier, screen assignment, paired peripheral and existing registration. Resolve collisions or discrepancies with the owner before continuing. Keep vendor peripherals such as Volcora out of the reset and provisioning list. Independently verify their Station bindings and expected input on the assigned host.
2. Inventory unsynced data, local settings, credentials and recovery keys. Make encrypted backups and test a restore on isolated storage. Verify independent administrative access to Station and the credential vault from a second machine. Print this procedure and the applicable family instructions or store them on independent offline media.
3. Pack the approved image, last working image, signed build metadata, verified digests, offline installers, drivers, cables and board-specific recovery tools. Test the bootstrap path without relying on the device being replaced. Keep the trusted build record, signing references and provisioning inputs separate. Keep all records, images, diagnostics and secrets outside Git.
4. Build deployed selections privately at one frozen revision. Compare the resolved profiles, included and excluded code, OS declarations, signatures and artifact hashes against reviewed inputs. Verify the full and reduced build matrix, both path audits and operational review independently.

## Authorized representative trial

Match the physical unit to the expected binding before issuing any new proof. Quarantine ambiguous or stale registrations. Invalidate old sessions, revoke prior credentials and prove an old registration cannot claim the ID, pair or receive events. Stop if it can. Start blank, install the verified selection, then provision separately with new credentials over the approved channel. Never restore authentication state. Confirm the preserved logical ID and binding from Station and the device before accepting events. Verify network, permissions, pairing and selected features after restart.

| Family | Trial and recovery |
| --- | --- |
| Android | Stage the APK and verified baked payload offline. Enroll device owner only where selected, grant required permissions and test capture, notifications or terminal behavior as applicable. Exercise interrupted update and rollback to the same selection. Recover with a clean compatible shell and baked payload. Check independent APKs separately. |
| macOS | Use the private staged signed app. Check bundle, entitlements, fresh Keychain, defaults, launch, shortcuts and selected capture or links. Recover from the saved signed archive and enroll anew. |
| ESP32 | Follow [board bootstrap](../../__platforms/esp32/tools/README.md). Verify board, budgets, flash layout, bootloader and partitions. Use separate fresh NVS including OBD. Check reconnect, individual drivers and simultaneous scanner and scale events where selected. Recover over the documented board channel with the matching image set and reprovision. Build only with isolated HOME, PlatformIO core, XDG and cache paths in ignored scratch and copied dependencies without writable links. |
| Chromium extension | Install the inspected MV3 package into a clean profile. Set the destination anew. Test toolbar, menus, selected text, standalone share and presence or absence of YouTube integration. Recover with the previous verified package in a clean profile. |
| Linux display | Install the package with screen-host/kiosk by the [Linux steps](../../__platforms/linux/README.md#install). Check the assigned page, sound, camera, video, display guard, keyboard guard, crash recovery and reload. Recover with `dayside-device.py rollback`. |

Keep ordinary browsers and fullscreen available on every display. Never require the terminal for Station access. On one unchanged installation exercise direct allowed and denied requests, confirm another permitted action still works, revoke and log out, then check old requests, subscriptions and visible data. Repeat after recovery. On failure isolate the unit, retain redacted diagnostics, reinstall the known good selection and repeat fresh provisioning. Never reactivate a retired identity.

## Evaluate a private ledger

Pass an array to `evaluate` in [evidence.mjs](../../tools/device/evidence.mjs). See the [synthetic fixture](../../tests/unit/device/evidence.test.mjs). The first row must come independently from the reviewed inventory and build record. Include the full Git revision, vendorBindingsVerified and targets. Use stable opaque references for target and binding, the platform, redacted selection, toolchain lock reference, artifact SHA-256 and previousRegistration (null only after confirming no prior registration). Use distinct target references for independently tested selections. For Chromium use extension as the selection label.

Supply one observed row per target with those same fields, revision and a unique fresh registration reference. For a device without a Station registration use the private provisioning event reference and verify no stale claim exists. Set hardware, recovery and each check to true only after verifying the underlying evidence. Record the tested unit, recovery artifact, date, operator and redacted proof privately. Use staleRegistrationRevoked only after verifying absence or revocation. Any gap stops release. The evaluator compares attestations and cannot validate their provenance, discover omissions in the source inventory or run hardware checks.
