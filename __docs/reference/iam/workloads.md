# CLI and scheduled job authorization

The [workload registry](../../../__backend/src/5_composition/access/workloadPolicies.mjs) records the dispatch control for each installed operation. A catalog binding grants no access. Each new command or job ID needs a reviewed policy and an installed dispatcher.

## Scoped CLI

The local operator listener verifies a private key over loopback. Recovery also requires distinct offline proof. The [inventory command](../../../tools/cli/identity-access.cli.mjs) asks the listener for the surface inventory before accessing scoped logs.

The [dscli guard](../../../tools/cli/_workloadGuard.mjs) checks the installation's data directory and primary household against the running server. In scoped mode, the operator must have a matching delegated binding in system auth under `dayside` → `jobs` for each command. The [operator authority](../../../__backend/src/3_applications/auth/LocalOperatorAuthority.mjs) returns a decision without disclosing service credentials. A write also needs the normal `--allow-write` flag.

For example, `dscli health aggregate` requires a binding for `cli.health.aggregate`. Its service principal needs a current `job.run` grant targeting resource type `job.<personId>` and ID `cli.health.aggregate`. Select that same person with `--user` or `DSCLI_USER_ID`. A different user, unverified release, missing binding, alternate backend URL or direct finance override prevents dispatch.

Use the same data volume and path as the server. Keep the operator key outside synced storage. The trusted local CLI runs with filesystem permissions. IAM cannot contain a shell with independent read access to the data tree. Legacy single-household commands retain earlier access rules.

## Scheduled work

1. The [server](../../../__backend/src/app.mjs) reads configured jobs for the scoped inventory even when cron is disabled. A missing or unreadable YAML source remains opaque.
2. The [dispatcher](../../../__backend/src/5_composition/access/workloadSurfaceInventory.mjs) requires exactly one binding for the operation, owned by the default household. An unbound legacy household can use the earlier scheduling path.
3. The dispatcher checks the service principal, credential revision and `job.run` permission for the target person and operation. The person must be an active member with a matching storage key. Ambient TV runs this check before reading the schedule on every tick.

## Evidence

The [CLI tests](../../../tests/isolated/api/access/scopedCli.test.mjs) exercise every installed `dscli` command with synthetic operator and workload proof. They check invalid proof, revocation, foreign targets and unauthorized log reads. The [scheduler tests](../../../tests/isolated/api/access/workloadSurfaceInventory.test.mjs) distinguish a configured empty schedule from a missing source. The [ambient tests](../../../__app_modules/household/screens/server/application/ambient/AmbientSchedulerService.test.mjs) check that a denied tick neither reads the schedule nor persists state. These tests do not establish live provider connectivity or production credential readiness.
