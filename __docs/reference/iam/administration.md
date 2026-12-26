# Household access administration

## API contract rollout

See [deployment settings](api-contracts.md#deployment-settings) for the default-off switch, the persisted NFC exception and the independent CI setting. When the IAM contract is installed, an authorized administrator can read the catalog at `GET /api/v1/admin/access/catalog`. See the [permission matrix](permission-matrix.md) for what each selection grants.

## Access mode

`GET` and `POST /api/v1/admin/access/mode` read the installation's [access mode](access-mode.md) and switch it between `off` and `warn`. They are mounted on the Admin router in every installation, with or without scoped sign-in, and need `access.policy.read` and `access.policy.write`. Setting the mode needs a session admitted by the browser policy or by scoped sign-in; where Admin trusts the house network it is read only. `enforce` is reported with its checklist and is never set or left through them.

## Policy operations

`app.mjs` calls `mountAdministration` on the real Admin parent at `/access` exactly once, in every installation. Registration rejects a second activation handler on that parent before adding any routes. The mount helper also supports mounting at the root of a standalone router, as used in the existing isolated application tests.

| Operation | Mounted HTTP interface |
| --- | --- |
| Read the policy, roles, assignments, people and history | `GET /api/v1/admin/access` |
| List the declared permissions | `GET /api/v1/admin/access/catalog` |
| List what a role can be given on | `GET /api/v1/admin/access/targets?roleId=` |
| Explain one decision | `POST /api/v1/admin/access/effective` with `{ revision, subject, action, resource }` |
| Preview a change | `POST /api/v1/admin/access/preview` with `{ revision, candidate }` |
| Publish a previewed change | `POST /api/v1/admin/access/activate` with `{ revision, digest }` from a successful preview |

A `candidate` always carries `householdId` and is one of:

| Change | Candidate |
| --- | --- |
| Create or change a role | `{ kind: 'saveRole', role: { id, name, direct: [permission], parents: [role] } }` |
| Remove a role nobody holds | `{ kind: 'retireRole', roleId }` |
| Give a role to a person | `{ kind: 'assign', assignment: { id, roleId, subject: { kind: 'person', id }, resource: null } }` |
| Take a role away | `{ kind: 'revoke', assignmentId }` |
| Personal allow or deny | `{ personId, action, effect }`, where `effect` is `allow`, `deny` or `inherit` |
| Create or change a group | `{ kind: 'saveGroup', group: { id, personIds } }` |
| Go back to an earlier revision | `{ kind: 'restore', sourceRevision }` |

Preview answers `{ digest, diff, changes }` and saves nothing. Activation answers `{ revision }`. A refusal is `403`, a policy that changed since it was read is `409`, and unreadable storage is `503`, each with `{ status }`.

### By mode

| Installation | Who the routes answer | What they do |
| --- | --- | --- |
| Scoped sign-in (`enforce`, or a household enrolled ahead of it) | The scoped sign-in's administrator, with a recent proof for a change | Read and change the policy that decides requests. The catalog routes need the IAM contract installed. |
| No scoped sign-in, mode `warn` | An administrator under today's Admin check | Read and change the saved policy [warning mode](warning-mode.md#what-it-judges-against) judges by |
| No scoped sign-in, mode `off` | An administrator under today's Admin check | Read only. `canChange` is false, and preview and activate answer `409 { code: 'read_only_in_off' }`. Nothing is saved. |

Without scoped sign-in (`unscopedPolicyAdministration.mjs`):

- **The check is on the server, for every one of the six routes, in both modes.** It is the Admin parent's own, asked again per request: somebody is signed in, the stored account behind the session still has a role that opens Admin, the session is live, and the household is the installation's own. With the browser policy on (`enabled: true`) that policy has already refused everybody else in front of Admin. Not signed in: `401`. Signed in without the right: `403`. The house network on its own is never enough. The person must also be an adult with the `owner` or `admin` role on the member list.
- Today's sign-in is the only proof there is, so it stands for the recent proof a change asks for under scoped sign-in.
- The policy read is the saved one, or the proposed one until `warn` saves it. `GET` adds `mode` (`off` or `warn`) and `policySaved`. Before a policy is saved nothing can be published: activation answers `409`.
- The editors work from the declared contracts, read without installing them. A role of permissions whose handler checks its own records is given across the household. A permission bound to one device (phone tags, meetings) is assigned once its contract is installed.
- A personal allow or deny exists for the money permissions that are plain reads, as it does under scoped sign-in.
- Nobody changes their own access: an administrator cannot give themselves a role or a personal exception, and the built-in `owner`, `admin` and `member` roles are not edited here. Who is owner or administrator comes from the member list.
- A request that cannot be checked or answered gets `503 { code: 'policy_unavailable' }` or `503 { status: 503 }`. The rest of Admin is not affected.
- While an installed contract cannot be read, preview and publish answer `503 { code: 'contracts_invalid' }`: its grants would look retired, and publishing would drop them. Reading still works.
- `GET` returns every person against every permission and is large (about half a megabyte for three people). Read it once for a page.

The read-only [access model](access-model.md) is mounted on the same parent at `/access`, ahead of these routes and in every mode. It answers its own seven paths and passes everything else on.

The retired `createHouseholdAccessRuntime` and `createAdminAccessPolicyRouter` prototypes have no tracked callers in the implementation checkout. No legacy HTTP adapter is installed. The household editors use the mounted operations above. Preview returns a diff and digest without changing the stored revision. Activation rechecks the current identity, policy revision, pending digest and recent proof before saving. A consumed digest cannot activate the same revision again.

The separate workload-management routes under `/api/v1/admin/access/workloads` manage workload credentials. Device authentication and eligibility, household routing, transport checks and operation-specific proof remain at their own boundaries because each verifies a different part of the invocation. Household grant changes cannot confer device identity or satisfy a proof challenge.

## Household role defaults and assignments

Household policies use the optional `roles`, `assignments` and `groups` arrays in `household-access/v1`. Existing policies load with empty arrays and retain their stored grants. Role access is calculated for each request, including read-only explanations. The built-in owner, admin and member bundles follow reviewed service permission declarations for active household members. Every ordinary household action defaults to admin and owner, so an administrator does not lose a feature when contracts are turned on. Sensitive actions and actions with an authority have no defaults and are granted by name. An adult with verified admin membership can inherit a newly declared ordinary admin action without editing household data. The action's authority, proof, caller, resource and eligibility checks still apply. In particular, the `admin.enter` default requires adult administrator membership and session proof, and an applicable explicit denial takes precedence.

Custom role definitions hold fixed action IDs in `direct` and explicit ancestor IDs in `parents`. The policy validates the inheritance graph and excludes privileged, person-scoped, installation and test-only actions from custom roles. An administrator who holds a sensitive household action can place it in a role only by naming it in `direct`; built-in bundles and future selections never add one. Custom inheritance of a built-in role is restricted to reviewed ordinary administrator defaults. A service selector with `includeFuture: true` matches its stable service ID and selected semantic effects against those same defaults. Fixed service selections store their action IDs in `direct` and have `includeFuture: false`. A read selection requires every effect of a selected action to be read. Assignments bind the resulting actions to their own subject and optional resource, including its type and ID. Workload assignments expand fixed actions and require the independently verified credential grants. Denying or removing a policy assignment affects the next decision.

Contract checks use the same role expansion for effective access diffs. Review changes to the catalog's authority, default-role and effect classifications before deployment. The reviewed permission snapshot records each action's authority explicitly. Historical snapshots without recorded authority are treated as restricted in custom role diffs, and the checker reports the newly resolved classification for review. The checker accepts `syntheticRoles` in its programmatic input for testing custom ancestor and selector changes. Keep these definitions synthetic and keep household policies in external scoped data.
