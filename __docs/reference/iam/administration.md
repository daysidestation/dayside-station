# Household access administration

An administrator manages access at **Admin → Access** (`/admin/access`), under HOUSEHOLD in the Admin menu. Administrators can open it in every [mode](access-mode.md). Members have no Access entry. The server checks administrator access on every route behind it.

Admin checks your sign-in when you move to another page. With ordinary browser sign-in, the previous page can stay visible for up to five seconds. Its controls and shortcuts pause while a spinner labelled **Opening the page** appears. Film review and the segment editor close immediately because they can send changes automatically. The next page opens only after the check succeeds. With scoped sign-in, Admin waits for a fresh session check before showing the page.

## The Access view

| Page | What an administrator does there |
| --- | --- |
| Overview, `/admin/access` | Checks the mode, follows links to lists and recent changes, or switches between Off and Warn after confirmation. Enforce is unavailable here. |
| Warnings, `/admin/access/warnings` | Filters [warnings and coverage](access-model.md#what-enforce-would-refuse-in-admin) by period. The warning list can also be filtered by who asked, API and kind of warning. |
| A person | Gives a custom role, takes an assigned one away, leaves a policy group, and sets a personal allow or deny where the server marks the permission editable. |
| [Groups](#managing-policy-groups), under People | Creates a group, chooses its members, assigns or removes roles, and reviews the group’s warnings and changes. |
| [Actions](access-model.md#actions-in-admin), `/admin/access/actions` | Finds permissions, APIs and pages. **Looking at** selects a role, person, screen or service. |
| **Actions → Looking at → All roles** | Opens a role. **Edit** changes a custom role’s name, parents, [patterns](permission-matrix.md) and [content limits](content-limits.md). Built-in definitions are read-only. |
| **New role** | Starts a custom role. Both `/admin/access/roles/new` and `/admin/access/new-role` open this editor. |
| History, `/admin/access/history` | Lists every saved revision, newest first, and goes back to any but the current one. |
| A shared screen | Changes the areas of a paired screen, after a review of what it gains and loses. Pairing, replacing and unpairing it stay on the Screens page. |
| A service | Reads the service’s call list and its source in code. |

### Finding a decision

**Needs attention** lists up to five issues in priority order. Choose a row to
open the underlying list. The **Count** column shows a dash when an issue
has no numeric count. In Warn, requests the policy **would refuse** still
go through the existing route checks. The **Warnings** page lists requests those checks
actually refused separately. The time window appears under the issue.

In **Actions**, choose **All** and search by name, ID or address. Open an action to see its sources under **Roles that give it**. Select a person, screen or service under **Looking at** and choose a **Target** when the answer depends on a particular device or record. The result describes the saved policy. For **Unknown**, use **Retry** when offered.

Choose **Pages** for browser entries. Under **APIs**, search by full path or operation ID. Open the exact method and variant. For example, `nfc.household~map` lists `nfc.household.map` under **Main permission** and `nfc.household.read` under **Also needs**. Admin entry and a valid session are also required.

**Roles that give it** describes the main permission alone. To check the exact variant, expand **Who has it, warnings and changes** and inspect the callers under **Who can use it**. A person denied `nfc.household.read` is absent from the map list even if their role gives `nfc.household.map`. The list reflects the saved policy. The request still needs its own checks.

To inspect a request safely, search for `nfc.household~read` and choose **POST read** at `/api/v1/admin/household/nfc`. With scoped sign-in and the reviewed NFC contract installed, an eligible viewer can follow **Open this request in the API Explorer** to `/admin/developer/api-explorer?operation=nfc.household~read`. Check the selected **read** variant and the JSON body. Opening the link sends no NFC request. Browser **Back** returns to the same entry and search.

### Reviewing a change

Review the proposed change and who gains or loses each permission before choosing **Publish**. Changing a custom parent changes what every descendant inherits, including future matches of its patterns. A separate policy grant to the parent stays with that role. Publishing saves a new revision. In Warn, check the revision on later warnings. Existing route checks still decide requests.

| Mode | The editors |
| --- | --- |
| `off` | Shown, switched off, with the reason. The policy is read only. |
| `warn` | Change the saved policy that [warning mode](warning-mode.md#what-it-judges-against) judges by. Entering `warn` saves that policy if the household has none. |
| `enforce` | Change the policy that decides requests, and ask for a recent proof of sign-in. |

With scoped sign-in, the role editors at `/admin/household/access` use the same policy operations. API Explorer has its own [simulation and role assumption checks](api-contracts.md#explorer-simulation). Without scoped sign-in both addresses lead to Access.

### Managing policy groups

Open **Admin → Access → People** and go to **Groups**. Choose **New group**,
enter a name and choose the people who belong to it. Access derives the
display name from the group ID. The name is fixed at creation. Groups made
elsewhere appear under **Other groups** by ID.

Group membership supplies the group’s roles subject to assignment eligibility, denials and the requirements of each action.
To change membership or give or remove a role, open the group and review
who gains or loses access. Ask another administrator to change a group’s roles
if you belong to it. In Warn, saving changes the policy used for warnings.
Existing checks on each API still apply.

You can choose a role when you create a group. One review covers two saves.
Access saves the group first, then checks the role against the saved group.
If the effect has changed or the second save fails, the group remains.
Open the group to review and give the role separately. If the server did
not confirm the first save, use **Check now** before trying again.

### Assigning a role to one phone

Use **People** for household-wide assignments. For one device, use
`/admin/household/access/assignments` with scoped sign-in, the installed
contract and recent sign-in proof. If the address returns to Access, this
installation does not have scoped sign-in. Leave the role unassigned until
the target can be selected.

1. In **Actions**, create a custom role such as Teacher with the individual permissions
   `nfc.tags.read` and `nfc.tags.map`. Leave out `nfc.tags.remove` and avoid a whole branch.
2. In **Assignments**, choose the person under **Subject**, then the role.
   Choose the enrolled phone under **Target**. Only phones eligible for
   every permission in the role appear. An empty list blocks the grant.
3. Choose **Preview assignment**, check the person and phone, then
   **Publish policy**. The phone still needs NFC eligibility, its own
   credential grant, the owner’s authorization and any required proof.
   To inspect the saved policy, choose the person and phone in **Actions**
   under **Looking at** and **Target**.
4. To withdraw the grant, find the direct assignment with that device,
   choose **Preview revoke** and publish. The next enforced request checks
   the current policy. Other grants can still give the same permission.

The same page lists eligible enrolled devices, services and agents with their
credential limits. A role must fit those limits on a single target. Revoking
the assignment leaves the credential itself in place. See the
[workload operations](#policy-operations) for credential management.

An account of another household can appear under **Subject** while a share
with it is current. It cannot use a role from this household, and publishing
the assignment does not change that. The page says so before you choose the
role and on a saved assignment. You can still revoke such an assignment.

Under **Policy groups**, enter a new group name and choose its members, or
edit an existing group's membership. Preview and publish the change. The
group id stays fixed. Saving a new id creates a separate group and does
not transfer the original group's assignments.

## Access mode

`GET` and `POST /api/v1/admin/access/mode` read the installation's [access mode](access-mode.md) and switch it between `off` and `warn`. They are mounted on the Admin router in every installation, with or without scoped sign-in, and need `access.policy.read` and `access.policy.write`. Setting the mode needs a session admitted by the browser policy or by scoped sign-in; where Admin trusts the house network it is read only. `enforce` is reported with its checklist and is never set or left through them.

## Policy operations

`app.mjs` calls `mountAdministration` on the real Admin parent at `/access` exactly once, in every installation. Registration rejects a second activation handler on that parent before adding any routes. The mount helper also supports mounting at the root of a standalone router, as used in the existing isolated application tests.

| Operation | Mounted HTTP interface |
| --- | --- |
| Read the policy, roles, assignments, people and history | `GET /api/v1/admin/access` |
| Read all [change history](#change-history) or filter by entity | `GET /api/v1/admin/access/history` with optional `?kind=role&id=reader` |
| List the declared permissions | `GET /api/v1/admin/access/catalog` |
| List what a role can be given on | `GET /api/v1/admin/access/targets?roleId=` |
| Explain one decision | `POST /api/v1/admin/access/effective` with `{ revision, subject, action, resource }` |
| Preview a change | `POST /api/v1/admin/access/preview` with `{ revision, candidate }` |
| Publish a previewed change | `POST /api/v1/admin/access/activate` with `{ revision, digest }` from a successful preview |

For installed catalog operations, choose a subject and one of that subject's
listed resources from `effectiveSubjects`. For household permissions on a
registered router, Admin and API Explorer use the owner recorded by the
dispatcher. If one permission covers several routers, each appears once.
Only the primary household can select installation-bound routers. Calendar
can serve each household separately, so it is also available to other households.
The decision applies to the selected router. A request for a particular
record can still need proof or a check by the service. Another household
or an unlisted target is refused.

A `candidate` always carries `householdId` and is one of:

| Change | Candidate |
| --- | --- |
| Create or change a role | `{ kind: 'saveRole', role: { id, name, direct: [permission], parents: [role], patterns?: [pattern], content?: limits } }`. A pattern is its text (`'*'`, `'school.*'`, `'school.reports.*'`, or one permission's id) or `{ pattern, effects?: [read, write, execute], ordinary?: true }`. Omitting a field removes it from the saved role. `selectors` from an older page is still accepted and is stored as the ordinary-only patterns it means. A role the policy does not accept (a blanket for a service nobody declares, a pattern written twice, limits that say nothing, parents that disagree about a limit) is refused with `403`, and so is a pattern [the one asking may not give](permission-matrix.md#who-may-give-a-pattern). |
| Remove a role nobody holds or inherits from | `{ kind: 'retireRole', roleId }` |
| Give a role to a person | `{ kind: 'assign', assignment: { id, roleId, subject: { kind: 'person', id }, resource: null } }` |
| Take a role away | `{ kind: 'revoke', assignmentId }` |
| Personal allow or deny | `{ personId, action, effect }`, where `effect` is `allow`, `deny` or `inherit` |
| Create or change a group | `{ kind: 'saveGroup', group: { id, personIds } }` |
| Go back to an earlier revision | `{ kind: 'restore', sourceRevision }` |

Preview answers `{ digest, diff, changes }` and saves nothing. For a role, `diff.roleChanges[]` carries `addedPatterns` and `removedPatterns`: each `{ pattern, effects?, ordinary?, label, covers: { total, sensitive, administratorLevel, services: [{ serviceId, count }] }, future, text }`, where `text` says in words what the pattern covers today, how many of those only administrators can do today, and that it also covers what is declared under it later. Activation answers `{ revision }`. A refusal is `403`, a policy that changed since it was read is `409`, and unreadable storage is `503`, each with `{ status }`.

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
- A role's content limits are saved with it and hide nothing: [content limits](content-limits.md#where-the-decision-runs) apply only under scoped sign-in, and warnings do not judge them.
- Nobody changes their own access: an administrator cannot give themselves a role or a personal exception, and the built-in `owner`, `admin` and `member` roles are not edited here. Who is owner or administrator comes from the member list, which only the owner changes ([Owner, administrator and member](#owner-administrator-and-member)).
- A request that cannot be checked or answered gets `503 { code: 'policy_unavailable' }` or `503 { status: 503 }`. The rest of Admin is not affected.
- While an installed contract cannot be read, preview and publish answer `503 { code: 'contracts_invalid' }`: its grants would look retired, and publishing would drop them. Reading still works.
- `GET` returns every person against every permission and is large (about half a megabyte for three people). Read it once for a page.

The read-only [access model](access-model.md) is mounted on the same parent at `/access`, ahead of these routes and in every mode. It answers its own eleven paths and passes everything else on.

Actions and the scoped role editors use the mounted policy operations above. Preview returns a diff and digest without changing the stored revision. Activation rechecks the current identity, policy revision, pending digest and recent proof before saving. A consumed digest cannot activate the same revision again.

The separate workload-management routes under `/api/v1/admin/access/workloads` manage workload credentials. Device authentication and eligibility, household routing, transport checks and operation-specific proof remain at their own boundaries because each verifies a different part of the invocation. Household grant changes cannot confer device identity or satisfy a proof challenge.

## Change history

An administrator can read the same history through either the policy or
`GET /api/v1/admin/access/history`. The dedicated read returns
`{ revision, history }`, newest first, without building the permission matrix.
GET and HEAD require `access.policy.read` under the same household and session
checks as the policy read. Both use `Cache-Control: no-store`.

Omit the query for the full list. Supply only `kind` and `id` together
for one person, role, policy group, screen or permission. Partial, unsupported, invalid or repeated filters
return HTTP 400 with `invalid_history_filter`. An exact id with no matching
change gives an empty list. An operation page can pass `kind=permission` and
the permission id to find rows that name it in `actions`.

Use `?kind=group&id=policy.helpers` for changes to that saved group, including
its creation, changes of members, assignments, removals and restores. A person’s
own separate changes stay on that person’s history. A group absent from the
current policy returns 404 `not_found`. Its older changes remain in the full
history.

Each row has a `sentence` and an `entities` list of `{ kind, id, label }`.
The sentence puts names beside ids. A missing name gets a descriptive label.
The reader compares the stored snapshots immediately before and after a
publication. This identifies changes such as editing an unused role, as well
as assignments, group membership changes and personal settings. A restored
revision retains `sourceRevision`. If an adjacent snapshot is unavailable,
only recorded subjects and targets can identify the change.

Only devices known as household screens are identified as screens. Pairing
and area edits outside the policy store do not create policy revisions.
A change of place belongs to the person whose place changed. A handover
belongs to both people. Failed and incomplete attempts remain marked.
The legacy audit kept up to 50 authorizations. An authorization without a
published revision has no changed entities.
The response excludes recovery snapshots, credentials and publishing account ids.

## Owner, administrator and member

Without scoped sign-in (`off` and `warn`) a person's place in the household is read from two files, and from nowhere else: the member's profile and the household file. `ProfileMembership.mjs` is the one reading of it.

| Place | What records it |
| --- | --- |
| Owner | The household file names the person as `head`, and their profile has `type: owner` (with the `sysadmin` role) |
| Administrator | The profile holds `admin` and `household-admin`: the first is what today's Admin and Finance checks read, the second is what the member list of the access rules reads |
| Member | Neither |

Only the owner changes it, on the person's page in the Access view ("Place in the household"). The Members page shows the place and links there.

| Operation | Mounted HTTP interface |
| --- | --- |
| Read everybody's place, and whether this sign-in may change it | `GET /api/v1/admin/access/membership` |
| Preview a change | `POST /api/v1/admin/access/membership/preview` with `{ change }` |
| Make a previewed change | `POST /api/v1/admin/access/membership/activate` with `{ digest, confirm? }` |

`change` is `{ kind: 'role', personId, role: 'admin' | 'member' }` or `{ kind: 'handover', personId }`. Preview answers `{ digest, summary, needsConfirm }` and saves nothing; a digest is good for five minutes, for the sign-in that asked, while the people it names stay as previewed.

- **Who may ask.** The routes sit behind the Admin parent's own check, asked again for every request, in `off` and in `warn`: not signed in is `401`, not an administrator is `403`. A change is then allowed to the owner alone, read from the stored files and never from the session: an administrator who is not the owner gets `403 { code: 'owner_only' }`.
- **The household always has an owner.** The owner's own role cannot be set (`409 owner_needs_handover`). Ownership leaves a person only by a handover to another adult who can sign in, and the outgoing owner stays an administrator. The handover is written in an order in which every state on the way has an owner and keeps the outgoing owner inside Admin.
- **One owner, by the head.** The owner is the person the household file names as `head`, whose profile has type `owner`. The type alone does not make an owner: a household may give it to each parent, and parent approval and supervision read it. A membership change gives the type to a new owner and never takes it from anybody. `GET /api/v1/admin/household/members/:username` answers the person's `place` (`owner`, `admin`, `member`) for the Members page.
- **A handover is confirmed twice.** Activation must repeat the successor's id in `confirm`, or it answers `400 confirm_required`. The page asks on a second step.
- **Who can be made an administrator or the owner.** An adult by the profile's birth year, with a password. A child's account is refused (`409 not_adult`), as is a person with no password (`409 no_sign_in`).
- **Nobody else's place moves.** A change rewrites the profiles of the people it names and, for a handover, the household's `head`. Every other role on those profiles is kept, and nobody else's place changes. The `head` is also the person the house acts for by default (health, fitness, feed, the assistants), so a handover moves that too; the summary says so. Readers that took the head at start follow at the next restart. The people named are signed out everywhere, since a session carries the roles it was created with.
- **History.** Each change is written to `household/auth/membership-history` before anything else, and is listed with the policy's revisions (`history` rows of kind `membership`, with `change`, `actor`, `person`, `from`, `to`). If History is unreadable or its first write is unconfirmed, the server returns `503 history_unavailable` with `retryable: true`. No profile, household or session has changed. Review the change again to get a new digest before retrying.
- **Interrupted changes.** A failed change gets a `failed` entry. If that correction cannot be saved, `503 membership_history_incomplete` tells the owner to check the household and profiles before trying again. If the server cannot confirm which head is on disk, it preserves both prepared profiles and returns `503 handover_unconfirmed`. Check the household and both profiles before any further changes. Once the household head changes, the successor owns the household. If a later step fails, the server returns `200` with `summary.warning` set to `handover_incomplete`, or `handover_history_incomplete` if the correction could not be saved. Only completed sign-outs appear in `signedOut`. Check both profiles and sign-ins. Do not repeat the handover.
- **Monitoring.** `access.membership.history_failed` identifies the change kind and the stage (`before`, `failed` or `incomplete`). `access.membership.change_incomplete` reports unfinished work after ownership moved.
- **No other way in.** `PUT /api/v1/admin/household/members/:username` refuses a profile edit that adds or removes `sysadmin`, `admin` or `household-admin`, or that makes or unmakes `type: owner`, and `PUT /api/v1/admin/household` refuses a new `head` (`409`, `membership_protected`). `roles` must be a list of plain role names (`400`), and the owner's `birthyear` and `household_id` are not edited. `POST /api/v1/auth/invite` for the owner's or an administrator's account answers `403 { code: 'owner_only' }` unless the owner asks: an invite sets that account's password. Before this any administrator could give those to anybody, themself included.

Under scoped sign-in the place comes from the saved member list and these routes are not mounted; the person's page shows the place without a control.

## Backing up and restoring the identity import

Importing the older accounts writes three things: the account credentials, a roster in each household, and the home registry. The registry is written last, and nobody resolves without it, so an import that stops partway lets nobody in. Run it again and it completes. A write error during the import takes everything back.

The import leaves each person's `auth/login` file as it was. To undo it, restore the whole data directory from a copy made before the import. The three belong together, so do not restore only one of them. Importing again from that copy gives each person the same account ID. `tests/isolated/api/access/legacyIdentityRestore.test.mjs` runs these cases on temporary files.

## Household role defaults and assignments

Household policies use the optional `roles`, `assignments` and `groups` arrays in `household-access/v1`. Existing policies load with empty arrays and retain their stored grants. Role access is calculated for each request, including read-only explanations. Built-in definitions follow verified membership. Owners and adult administrators gain eligible household permissions as services declare them. Owner-only permissions stay with the owner. Members receive declared member defaults. The policy may also grant a permission separately to a role. The action's authority, proof, caller, resource and eligibility checks still apply. In particular, `admin.enter` requires adult administrator membership and session proof, and an applicable explicit denial takes precedence.

Custom role definitions hold [patterns](permission-matrix.md) in `patterns`, single permissions in `direct` and explicit ancestor IDs in `parents`. The policy validates the inheritance graph and keeps owner-only, access-administration, person-scoped, installation and test-only actions out of custom roles, whatever pattern they hold. A pattern grants eligible permissions on its path to an adult of the household, including matching sensitive and administrator-level actions. It confers no administrator membership. An eligible permission named in `direct` covers that ID alone. A role starts with no pattern. Custom inheritance of a built-in role is restricted to that role's reviewed ordinary defaults. A `selectors` entry in a revision saved earlier is read as the ordinary-only pattern with the same coverage. Assignments bind the resulting actions to their own subject and optional resource, including its type and ID. Workload assignments expand fixed actions and require independently verified credential grants. Patterns apply only to people. Removing an assignment changes subsequent policy decisions. In Warn this affects warnings.

Contract checks use the same role expansion for effective access diffs. Review changes to the catalog's authority, default-role and effect classifications before deployment. The reviewed permission snapshot records each action's authority explicitly. Historical snapshots without recorded authority are treated as restricted in custom role diffs, and the checker reports the newly resolved classification for review. The checker accepts `syntheticRoles` in its programmatic input for testing custom ancestor and selector changes. Keep these definitions synthetic and keep household policies in external scoped data.

## The permission catalog

Actions reads the owner declarations in every installation. `GET /api/v1/admin/access/catalog` answers once the IAM contract is installed. See [deployment settings](api-contracts.md#deployment-settings) for the switch and the persisted NFC exception, and the [permission matrix](permission-matrix.md) for what each selection grants.

Each catalog permission has a nonempty `callerKinds` array of distinct values from `account`, `device`, `service` and `anonymous`. A role pattern covers only actions that include `account`. A device or service action can still be named individually when the policy permits it. The permission tree supplies the same information in `conditions.callerKinds` for the branch shortcuts.

When the catalog is available, `GET /api/v1/admin/access` includes `roles`. A built-in role's `direct` lists its full membership permissions. Its `asParent` lists the distinct permission IDs that a custom role inherits from that parent. An empty array means the parent contributes no actions. A custom parent supplies its expanded `direct` and `inherited` actions.

The editor checks that both responses have the same `roleCatalogVersion` and that the catalog contains the reported `roleCatalogSize` entries. It counts each action once across names, patterns and parents. If the evidence needed for the draft is missing or inconsistent, the count is unavailable.
