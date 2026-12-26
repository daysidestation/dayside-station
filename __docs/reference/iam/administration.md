# Household access administration

## API contract rollout

See [deployment settings](api-contracts.md#deployment-settings) for the default-off switch, the persisted NFC exception and the independent CI setting. When the IAM contract is installed, an authorized administrator can read the catalog at `GET /api/v1/admin/access/catalog`. See the [permission matrix](permission-matrix.md) for what each selection grants.

## Access mode

`GET` and `POST /api/v1/admin/access/mode` read the installation's [access mode](access-mode.md) and switch it between `off` and `warn`. They are mounted on the Admin router in every installation, with or without scoped sign-in, and need `access.policy.read` and `access.policy.write`. Setting the mode needs a session admitted by the browser policy or by scoped sign-in; where Admin trusts the house network it is read only. `enforce` is reported with its checklist and is never set or left through them.

## Policy operations

The installed server creates `createAccessFoundation` through scoped authentication. Its policy store, membership directory, action catalog and AccessService are shared by the policy administration application. `app.mjs` calls `mountAdministration` on the real Admin parent at `/access` exactly once. Registration rejects a second activation handler on that parent before adding any routes. The mount helper also supports mounting at the root of a standalone router, as used in the existing isolated application tests.

| Previous policy operation | Mounted HTTP interface |
| --- | --- |
| Check household access and inspect policy | `GET /api/v1/admin/access` |
| Preview a personal exception | `POST /api/v1/admin/access/preview` with `{ revision, candidate }` |
| Write policy using PUT | `POST /api/v1/admin/access/activate` with `{ revision, digest }` from a successful preview |

The read-only [access model](access-model.md) is mounted on the same parent at `/access`, ahead of these routes and in every mode. It answers its own seven paths and passes everything else on.

The retired `createHouseholdAccessRuntime` and `createAdminAccessPolicyRouter` prototypes have no tracked callers in the implementation checkout. No legacy HTTP adapter is installed. The household editor uses the three mounted operations above. Preview returns a diff and digest without changing the stored revision. Activation rechecks the current identity, policy revision, pending digest and recent proof before saving. A consumed digest cannot activate the same revision again.

The separate workload-management routes under `/api/v1/admin/access/workloads` manage workload credentials. Device authentication and eligibility, household routing, transport checks and operation-specific proof remain at their own boundaries because each verifies a different part of the invocation. Household grant changes cannot confer device identity or satisfy a proof challenge.

## Household role defaults and assignments

Household policies use the optional `roles`, `assignments` and `groups` arrays in `household-access/v1`. Existing policies load with empty arrays and retain their stored grants. Role access is calculated for each request, including read-only explanations. The built-in owner, admin and member bundles follow reviewed service permission declarations for active household members. Every ordinary household action defaults to admin and owner, so an administrator does not lose a feature when contracts are turned on. Sensitive actions and actions with an authority have no defaults and are granted by name. An adult with verified admin membership can inherit a newly declared ordinary admin action without editing household data. The action's authority, proof, caller, resource and eligibility checks still apply. In particular, the `admin.enter` default requires adult administrator membership and session proof, and an applicable explicit denial takes precedence.

Custom role definitions hold fixed action IDs in `direct` and explicit ancestor IDs in `parents`. The policy validates the inheritance graph and excludes privileged, person-scoped, installation and test-only actions from custom roles. An administrator who holds a sensitive household action can place it in a role only by naming it in `direct`; built-in bundles and future selections never add one. Custom inheritance of a built-in role is restricted to reviewed ordinary administrator defaults. A service selector with `includeFuture: true` matches its stable service ID and selected semantic effects against those same defaults. Fixed service selections store their action IDs in `direct` and have `includeFuture: false`. A read selection requires every effect of a selected action to be read. Assignments bind the resulting actions to their own subject and optional resource, including its type and ID. Workload assignments expand fixed actions and require the independently verified credential grants. Denying or removing a policy assignment affects the next decision.

Contract checks use the same role expansion for effective access diffs. Review changes to the catalog's authority, default-role and effect classifications before deployment. The reviewed permission snapshot records each action's authority explicitly. Historical snapshots without recorded authority are treated as restricted in custom role diffs, and the checker reports the newly resolved classification for review. The checker accepts `syntheticRoles` in its programmatic input for testing custom ancestor and selector changes. Keep these definitions synthetic and keep household policies in external scoped data.
