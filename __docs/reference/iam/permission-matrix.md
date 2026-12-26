# Permission matrix

[Identity and access management](README.md) · [Deployment settings](api-contracts.md) · [Household policy](administration.md)

A role holds **patterns**. A pattern is `*`, a prefix followed by `.*`, or one permission's id. It covers every permission beneath it: the ones that exist now and the ones declared later, sensitive ones included. A new operation's permission falls under a prefix some role already holds, and nobody has to add it.

| A role holds | It covers |
| --- | --- |
| `*` | Everything a role can hold |
| `school.*` | Every permission the service `school` declares |
| `school.reports.*` | Every permission under that prefix |
| `school.* (read)` | Those of them whose every effect is a read |
| `school.read` | That one permission |

## What a pattern is matched against

A pattern is matched against a permission's **path**, segment by segment, never against a route or an HTTP verb. The path is the permission's id when the id starts with the service that declares it. About a third of the declared ids do not (`admin.<service>.…`, `installation.<service>.…`, `cli.…`, `operator.…`). Those keep their ids, which are stored in policies, contracts and tests, and their path leads with the service instead:

| Id | Declared by | Path |
| --- | --- | --- |
| `school.read` | `school` | `school.read` |
| `admin.shutdown.read` | `shutdown` | `shutdown.admin.read` |
| `installation.shutdown.read` | `shutdown` | `shutdown.installation.read` |
| `cli.finance.accounts` | `finance` | `finance.cli.accounts` |
| `admin.enter` | `iam` | `iam.admin.enter` |

So `shutdown.*` is everything `shutdown` declares and nothing else, and no blanket reaches a permission of another service. `admin.*` is not a pattern: no service is called `admin`. A blanket's first segment must be a declared service. A single permission is named by its id. `GET /api/v1/admin/access/catalog` and `permissions/:id` give each permission's `path`, and a page that shows a tree shows the path. [permissionPatterns.mjs](../../../__capabilities/iam/server/domain/permissionPatterns.mjs) holds the grammar and the path; a [test](../../../tests/isolated/api/access/permissionPatterns.test.mjs) checks that every declared permission has a path of its own under its service.

## What a pattern covers, and what it never reaches

On a role a household makes, a pattern covers everything on its path that a person of the household can call: sensitive permissions, and the ones only an administrator could use before the role held the pattern. A teacher holds `school.*` and can do everything in School; a coach holds `fitness.*`. It is read against the declared permissions on every decision, so nothing is stored but the pattern.

The role carries those permissions and nothing else. Its holder is not an administrator: they cannot enter Admin, read or change the access policy, or use an administrator's permission of any other service. Only an adult of the household receives an administrator-level permission this way.

| Never covered by any pattern | Why |
| --- | --- |
| Test-harness powers | They exist only in a [test installation](test-harness.md). A household role cannot carry a harness name, and `*` does not expand to a `harness.` action. |
| Another household's data | A policy gives nothing to a caller of another household, and a resource of another household is refused before any grant is read. |
| Owner-only actions | Changing who is owner or administrator. Only the owner holds them, by membership. |
| The administration of access | Entering Admin, reading and changing the access policy, invitations and sessions. A role that could rewrite the policy would hold whatever it wrote, so these stay with administrators by membership. |
| The Admin console's own operations | Ids that start `admin.` are served behind the door into Admin, which no role opens. A pattern that listed them would hand over something its holder could not use. |
| A person's own records | `person` permissions (a person's notes, health, journal, their own sessions) belong to that person and are decided by whose record it is, never by a role. |
| The installation | `system` permissions (`installation.…`, `cli.…`, `operator.…`) are the installation's authority, held by installation roles outside the household's policy. |
| What only a device or a service calls | A device or a service is given a permission by name, with its target. A pattern is for people. |
| Acting as another person, and enrolling a credential | `explorer.assume` stays a grant made by name; an effect that is not a read, a write or a run is not a role's. |

`roles/:id` counts, in `covers.withheld`, the permissions that sit under a role's blankets by name and are kept back by one of these, and in `covers.administratorLevel` the ones it holds that were an administrator's alone.

An app can be made of more than one path: School declares `school` and `measures`. The model's summary lists, for each app, the prefixes that make it up (`apps[].prefixes`), so "the whole app" is those few patterns.

A person's explicit deny beats a pattern. Roles stack: a role with parent roles holds its parents' patterns too, and the role's page names the parent each comes from.

## Built-in roles

Nothing is stored for them. They are computed from verified membership:

| Role | Holds |
| --- | --- |
| Owner | `*`: every household permission a person can call |
| Administrator | `*` without the owner-only actions |
| Member | The defaults the contracts declare for a member |

A household permission declared later is the owner's and the administrator's at once, without a new policy revision. An administrator needs no grant for one, and loses one only by an explicit denial. The rule reads the permissions the contracts declare: an action the server defines for itself and no contract declares is given by the saved policy's grants, as before. The grants a starter policy lists for them are still read and add nothing. `*` belongs to membership: a custom role that names `admin` or `owner` as a parent, or a built-in role given by an assignment, gets that role's reviewed ordinary defaults and no more.

## Who may give a pattern

Only an administrator changes a role, and nobody gives more than they hold:

- `*` is the owner's alone to give, because it also covers what is declared later: putting it on a role, giving it to a role as a parent, and giving a role that holds it to a person or a group.
- Any other pattern is checked permission by permission: the one giving it must hold everything it covers today. A blanket that contains administrator-level permissions is therefore an administrator's or the owner's to give, and the review says how many it hands over.
- Nobody adds a pattern to a role they hold themselves, directly, through a parent role or through a group.
- A role cannot be its own ancestor.

## Whole-service selections saved earlier

A role saved before patterns may hold `selectors: [{ serviceId, effects, includeFuture }]`. One with `includeFuture: true` is read as the pattern `<serviceId>.* (ordinary only)`, with its effects: it covers the service's reviewed ordinary administrator defaults, exactly as it did, and does not gain the sensitive permissions a new pattern covers. One with `includeFuture: false` gave nothing of its own. A role is written with `patterns` from its next save on, `{ pattern, effects?, ordinary? }` where it is narrowed, and `selectors` is stored no more. To widen an ordinary-only pattern, replace it with the plain one; the review says what that adds.

## Installed declarations

The [IAM](../../../__capabilities/iam/api.contract.yml) and [NFC](../../../__capabilities/device-dispatch/api.contract.yml) manifests declare these permissions. Availability depends on [startup selection](api-contracts.md#deployment-settings). A default role supplies only the grant portion of a decision. Other services declare their permissions in their own `api.contract.yml`; `/admin/household/access` lists them all with their default roles. A default role matters for a member, and for a selection saved earlier; the owner and an administrator hold a household permission with or without one.

| Service | Action | Effects | Default roles | Additional boundary |
| --- | --- | --- | --- | --- |
| IAM | `admin.enter` | Read | Admin, owner | Adult administrator, session and app target |
| NFC | `nfc.tags.read` | Read | Admin, owner | Enrolled NFC-admin phone, device and owner grants for tag lists and details |
| NFC | `nfc.household.read` | Read | Admin, owner | Adult administrator authority and household browser session |
| NFC | `nfc.household.map` | Write | Admin, owner | Adult administrator authority, household browser session and read access |
| NFC | `nfc.household.remove` | Write | Admin, owner | Adult administrator authority, household browser session and read access |
| NFC | `nfc.tags.map` | Write | Admin, owner | Verified device and eligible administrator |
| NFC | `nfc.tags.remove` | Write | Admin, owner | Verified device and eligible administrator |
| NFC | `nfc.taps.submit` | Write, execute | Member, admin, owner | Verified device and owner, including tap proof |
| OTP | `otp.cards.enroll` | Provision | None | [Enrolled administrator phone](../state-gates/otp-credentials.md#card-enrollment), explicit grants and a fresh biometric signature |
| Tablet | `tablet.escape.request` | Write | None | [Dedicated tablet credential](devices.md#tablet-escape), explicit device and owner grants, parent code or phone approval |

Map and remove share an HTTP endpoint. The selected command determines the permission. A successful map does not grant permission to inspect the assignment. Tap submission can record data and trigger an effect, so neither a read-only nor a write-only selection covers it. A read grant alone cannot submit a tap.

## NFC privilege review (2026-12-20)

The NFC management expansion adds the read, map and remove variants of `POST /api/v1/admin/household/nfc` to the reviewed administrator and owner defaults. All three apply to the caller's verified household and require independent adult administrator authority. The browser map and remove variants also require `nfc.household.read` before changing an assignment and returning its updated detail. Explicit denials and session revocation remain effective.

`nfc.tags.read` retains its previous device scope and defaults and adds the `read` variant of `POST /api/v1/device/:deviceId/nfc/admin`. It can list or inspect tags without recording a scan, submitting a tap or altering an assignment. The enrolled phone must have NFC admin eligibility and both its credential and its current owner must authorize the read. Unlock or signing proof continues to apply to mutations according to the phone configuration. Existing conditional uses of `nfc.tags.read` for map, remove and tap disclosure remain in effect.

The household permissions are authority-restricted and excluded from custom direct actions, patterns and inherited built-in defaults. Existing delegable phone read selections can use the new read variant with the same device and owner requirements. The three additional household permissions and the extra phone read operation have been reviewed without changing activation settings.

## Checks that ask a role directly

Some operations must stay restricted while enforcement is off. They ask `rolesAllow(roles, permission)`, and one table in [rolePermissions.mjs](../../../shared/contracts/rolePermissions.mjs) says which roles hold each permission. Code never names a role itself: `parent` and `guardian` are role ids some households store, and a dorm or a barracks would use others. Write "admin" in text people read. Keep the ids that are already stored; renaming one needs a migration.

For participant management and state gates, pass `{ scoped: true }` only with the roles of the current authenticated membership in this household. A scoped owner can administer state gates and attest. A scoped owner or admin can manage participants. Legacy sessions and network roles keep their earlier host and state-gate checks. Hosting a party game still requires a game host role.

## How a role is stored

| Selection | Stored representation | What happens when a permission is declared later |
| --- | --- | --- |
| Built-in owner, admin or member | Verified household membership | Owner and administrator hold it at once; a member only when it is declared as a member default |
| A pattern, such as `nfc.*` | Its text in `patterns` | Covered when it falls under the prefix |
| A narrowed pattern, such as `nfc.* (read)` | `{ pattern, effects }` in `patterns` | Covered when it falls under the prefix and every effect is listed |
| One permission | Its id in `direct` or `patterns` | Nothing |
| Inherited role | Role IDs in `parents` | Follows its ancestors' patterns |
| Device or service credential | Fixed grants and assigned targets | Requires independently authorized credential scope |

Bind the role to a subject and optional resource on the assignment. A role assigned for one phone cannot extend that assignment to another phone.

The [role evaluator](../../../__capabilities/iam/server/domain/roleGrants.mjs) checks each pattern independently. Combining NFC read on phone A with NFC administration on phone B never grants write on A. A narrowed pattern needs every declared effect of a permission to be listed.

The server still checks scope, current membership, caller kind, resource, denials, proof and device eligibility. For enrolled NFC dispatch, check both the device and its assigned owner. See [device authentication](devices.md) and [policy administration](administration.md).

## Test-harness roles

`oculusDei`, `spiritusDei`, `manusDei`, `incarnatioDei`, `angelusDei`, `tempusDei`, `verbumDei` and `opusDei` are reserved names. Household role policy refuses them. They work only in an installation made of invented data, where they select `*.read`, `*.write`, `*.execute`, `*.impersonate`, `*.inject`, `*.clock`, `*.provision` and the union of the seven. Those are selections by effect across services, which no household pattern can say. `GET /api/v1/admin/access/system` lists them read-only, marked as a test installation's. See [test-harness roles](test-harness.md) for the fence and how to write a test with them.
