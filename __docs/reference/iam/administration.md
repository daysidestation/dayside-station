# Household access administration

The installed server creates `createAccessFoundation` through scoped authentication. Its policy store, membership directory, action catalog and AccessService are shared by the policy administration application. `app.mjs` calls `mountAdministration` on the real Admin parent at `/access` exactly once. Registration rejects a second activation handler on that parent before adding any routes. The mount helper also supports mounting at the root of a standalone router, as used in the existing isolated application tests.

| Previous policy operation | Mounted HTTP interface |
| --- | --- |
| Check household access and inspect policy | `GET /api/v1/admin/access` |
| Preview a personal exception | `POST /api/v1/admin/access/preview` with `{ revision, candidate }` |
| Write policy using PUT | `POST /api/v1/admin/access/activate` with `{ revision, digest }` from a successful preview |

The retired `createHouseholdAccessRuntime` and `createAdminAccessPolicyRouter` prototypes have no tracked callers in the implementation checkout. No legacy HTTP adapter is installed. The household editor uses the three mounted operations above. Preview returns a diff and digest without changing the stored revision. Activation rechecks the current identity, policy revision, pending digest and recent proof before saving. A consumed digest cannot activate the same revision again.

The separate workload-management routes under `/api/v1/admin/access/workloads` manage workload credentials. Device authentication and eligibility, household routing, transport checks and operation-specific proof remain at their own boundaries because each verifies a different part of the invocation. Household grant changes cannot confer device identity or satisfy a proof challenge.
