# Cold start a Dayside Station

A cold start begins with a healthy server, fresh data and media folders, no claimed owner, no installed packs and no history. **Use new storage for every rehearsal.** If an existing station unexpectedly opens Setup, stop and check its mounts. Reconnecting the original storage may recover the household.

Choose the path that matches the installation.

- **Household owner** — Follow [installation](installation.md), create your own household and optionally [install starter content](#install-starter-content). Skip both studio seeds.
- **Release operator** — [Test the public seed alone](#test-the-public-seed-alone) with a disposable installation. Follow the [publication runbook](starter-library-publication.md) for distribution.
- **Demo operator** — [Rehearse the three stages](#rehearse-the-three-stages) in an isolated instance. Stop at the state needed for the demonstration.

## What belongs where

| Stage | What it answers | Example | Where to keep it |
|---|---|---|---|
| 1. Private household profile | Who lives here and how is the station configured? | Members, roles, time zone, screens, weekly ride goal | Private Ops repository for the instance recipe and provisioning scripts. Private media storage for portraits. |
| 2. Public Starter Library | What can a household use offline? | Ride video, instructions, captions and credits | App repository for reusable installer code and pack definitions. Reviewed release files on the content origin. |
| 3. Ongoing activity simulation | What has happened so far, and what happens next? | Completed rides, new tasks, purchases and a viewer resuming an episode | Private Ops repository for scenario inputs, clock, seed and scheduler. Private run storage for generated events and progress. |

Keep this directory for instructions. Shared generator code and synthetic test fixtures can live with the app. Keep instance settings, host commands and cast-specific inputs in the private operator kit. Keep passwords and signing keys in secret storage. Keep generated data, media, receipts and checkpoints outside Git. Never build a public release by copying a populated station.

## Install starter content

1. Complete owner setup and sign in. If the library has no source yet, configure the [Starter Library settings](../reference/core/starter-library.md#settings) and restart the server. An unconfigured library is empty by design.
2. Open **Admin → Household → Starter Library**. Select packs and preview the dependencies, download size and credits. Confirm the reviewed selection or skip installation.
3. Check the installed items before using them. On a new station, installation should create no workouts, tasks, transactions or watch history. On an existing station, compare the roster, assignments, progress and personal media with their previous state.
4. Disconnect the content origin while keeping the station reachable. Restart the station and open an item from each selected pack in its reader. Check the credits and playback or page assets. Use a disposable copy if opening the item records progress.

## Test the public seed alone

Use a separate empty root. The private operator kit's `public-only` command exercises the installer without an owner or demo profile. This is independent of the owner setup flow.

For a simulated CDN, keep the signed release metadata and artifact folder outside the station's data and media. Pin the catalog digest and provision trusted catalog and review keys independently. The rehearsal installer reads files from the folder. The ordinary station uses an HTTPS artifact origin.

1. Preview a single pack. Verify that preview downloads no media. Confirm and compare the installed packs and assets with the selection and its required dependencies.
2. Remove access to the artifact folder and repeat the offline checks above. Confirm there are no household profiles, private footage, demo markers, activity records or refresh workers.
3. Rehearse a failed update on scratch storage. The previous edition must still open. Verify a withdrawn asset returns HTTP 404 at its old URL. Preserve the latest signed withdrawal policy across restores.

A passing rehearsal grants no publication rights.

## Rehearse the three stages

Use the private Ops repository's `docs/tooling/coldinstall/three-stage/README.md` for host access, image preparation and recovery. Run the commands below from the installed operator kit on a disposable target. They require the version with `coverage`, `--source` and `--packs`. Check `./station --help` first. Stop if the installed kit lacks these commands or the target shares storage with an owner.

Choose unused run IDs. Save the exact image ID, source, catalog digest, pack versions, private media manifest, scenario seed, time zone and timestamp with the run. The example uses the default rehearsal source and a fixed instant. Run one step at a time and check its result before continuing.

```sh
at=2026-12-29T21:20:00-08:00
run=take-001

./station profile "$run" --at "$at"
./station coverage "$run"

./station content "$run"
./station coverage "$run"

./station history "$run"
./station coverage "$run"
./station check "$run"
```

| Checkpoint | Evidence required before proceeding |
|---|---|
| Empty | A fresh root with no roster, installed packs or events. The kit captures this before creating the profile. |
| Profile | The intended household can sign in. Goals and roles exist. No installed packs or simulated history. |
| Content | The selected editions open offline. Any studio footage is accounted for separately. All four priority histories are still empty. |
| History | Workouts, organizer tasks, financial transactions and watch progress belong to the intended household. Installed asset digests still match. The disconnected boot check passes. |

For a single-pack candidate rehearsal, run `./station public-only library-001 --source candidate --packs books`, then `./station coverage library-001 --source candidate`. Supply the same source on subsequent commands. Pack selection is fixed when the run is created. Candidate runs stay offline.

### Prove repeatability

```sh
./station all take-002 --at "$at"
./station compare "$run" --against take-002
./station check take-002
```

Expect matching preboot activity and content evidence with distinct credentials and household identities. Inspect the private kit's `coverage.md` for the measured records and gaps. A configuration entry alone does not demonstrate activity.

### Keep a demo current after cold start

The history command fills the timeline up to the chosen instant. A live demo also needs a recurring worker. It advances the simulation to local time every 15 minutes, even when nobody opens the app. An interval with no scheduled events can leave the counts unchanged.

1. Identify the scheduler before enabling anything. The standard demo image runs the loop in `tools/docker/demo-entrypoint.sh`. A studio that overrides that entrypoint needs a supervised worker or a separate scheduled Docker job. Choose exactly one. The private kit documents the separate job in `simulation/README.md`.
2. Check the target household and run the simulator against a copy. Replay the same instant twice, then advance the copy a week. Look for new workout sessions, task IDs, transactions and plays. Check that visitor edits and installed media survive. Never advance the live clock to test catch-up.
3. Activate the verified instance separately. Enable the scheduler for that household and check its last successful refresh again after a scheduled interval. A healthy web server alone does not prove that the simulator is running. A replacement household needs a fresh identity check.
4. Keep external providers disconnected. Local interactive task and feed helpers have their own startup requirements. Follow the private guide for those services.

Before recording, pause refresh and let any active write finish. Keep the original preboot evidence for comparison. A retake restores a saved scene. A cold reset starts with new storage and a new run ID.

If a stage fails, preserve the failed run for inspection, correct the input and start a new run. Keep the previous working instance available until verification succeeds. For older runs without receipts, use the matching legacy verification tools. Never manufacture missing evidence.

## Reset a disposable demo to owner setup

Only a dedicated, disposable installation of the demo image supports this operation. The ordinary image has no eraser. The fictional household marker alone never enables it.

1. Use the normal server entrypoint in the demo image with the shell supervisor as PID 1. Disable automatic seeding. Bind separate writable directories named `data` and `media` from one disposable Linux run directory named `oyl-YYYYMMDDhhmmss-N` to the corresponding directories under `/usr/src/app`. Never share these directories with another station or nest other mounts inside them.
2. Bind the external simulator's exclusive lock file read-only at `/run/demo-writer.lock`. Set `DAYSIDE_DEMO_RUN` to the absolute host run directory and `DAYSIDE_DEMO_RESET=true` only for this container. The supervisor checks the mounts and takes the same lock as the simulator before erasure. The simulator must verify its household generation under that lock before each write.
3. As an administrator open **Household → App setup → Reset demo station**. Type `RESET DEMO` and choose **Erase everything and start over**. This deletes both directories' contents, including accounts, secrets stored there, history, installed packs and hidden files. The signed origin, external withdrawal policy, host backups and deployment settings stay outside the wipe.
4. Wait for `/setup`. Issue a new one-time code with `docker exec -u node CONTAINER node tools/cli/setup-code.cli.mjs --username NAME`. Sign up with a new owner. The previous sign-in no longer works. The simulator refuses the new generation. The reset control remains available to the new administrator.

If erasure stops partway through, keep the station offline. Inspect the mounts and the supervisor log. A remaining `.demo-reset-incomplete` marker prevents startup. Provision fresh disposable directories instead of claiming a partially erased household.

### After claiming a fresh station

Sign in to **Admin → Household → App setup**. Choose interests, optionally connect a service, and review starter packs. Matching topics are labeled. No pack is selected for you. Skip to the launcher at any point. Resume from App setup, or use **Start guided setup** there to repeat the guide with the same owner. The launcher offers **Continue setup** to admins when a step is unfinished. Existing households keep their current settings.

New owners begin in [warn mode](../reference/iam/access-mode.md). Access checks record what they would refuse. Enforcement requires the separate [activation procedure](identity-access-rollout.md). The demo reset always requires administrator sign-in.

To rehearse downloads locally, mount the signed release's artifact directory read-only at `/demo-cdn/artifacts` and set `DAYSIDE_DEMO_CDN=true` without an HTTPS artifact origin. Use the normal release, key and policy settings. The simulated origin supplies only bytes requested by the installer. A configured HTTPS origin takes precedence.
