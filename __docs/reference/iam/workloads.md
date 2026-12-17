# CLI and scheduled job authorization

The December 16, 2026 rehearsal counted 48 CLI operations and 15 jobs. Of these, **37 still need enforcement evidence**. The [policy registry](../../../__backend/src/5_composition/access/workloadPolicies.mjs) describes each operation. A catalog binding identifies the expected control. It grants no access and cannot prove that an installed credential works.

| Dispatch path | Count | Authority and limits |
| --- | ---: | --- |
| Local operator | 12 | The loopback listener verifies operator proof for each request. |
| General CLI | 36 | Pending. The 35 `dscli` operations inherit local file and provider access. `identity-access inventory` can read logs without calling the operator listener. |
| Delegated jobs | 14 | Bound only when the delegated dispatcher is installed. Each run still requires a valid binding and workload proof. |
| Ambient TV | 1 | Pending. Its separate scheduler lacks evidence of delegated authorization. |

## Choosing a CLI operation

Use `identity-access surface-inventory` to inspect the running server through the [operator client](../../../tools/cli/_identityOperator.mjs). A successful `identity-access inventory` run alone cannot verify access to that listener. Likewise, a write flag on `dscli memory write` expresses intent without establishing who may change that memory.

The [operator authority](../../../__backend/src/3_applications/auth/LocalOperatorAuthority.mjs) checks the local key. Owner and factor recovery require distinct offline proof. Keep both credentials out of logs and reports.

## Diagnosing a denied job

1. Check whether [server composition](../../../__backend/src/app.mjs) installed delegated dispatch. A matching legacy household with no job bindings can run without it.
2. Check system auth under `dayside` → `jobs`. The [dispatcher](../../../__backend/src/5_composition/access/workloadSurfaceInventory.mjs) requires exactly one binding for the operation, owned by the default household.
3. Verify the service principal, credential revision and `job.run` permission for the target person and operation. The person must be an active member of that household with a matching storage key.

The [dispatch test](../../../tests/isolated/api/access/iamRollout4.test.mjs) runs a synthetic job and agent assignment, revokes workload proof and checks that neither effect runs again. The [operator tests](../../../__backend/src/3_applications/auth/LocalOperatorAuthority.test.mjs) cover invalid peers, expiry and recovery. The [inventory tests](../../../__backend/src/5_composition/access/workloadPolicies.test.mjs) check which operations remain pending. These tests do not exercise every installed job or production key.
