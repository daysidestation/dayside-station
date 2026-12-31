# The access model, read-only

The read-only routes under `/api/v1/admin/access/` describe the declared
permissions and the saved policy. **Actions** combines them with each API,
page, live topic, command and scheduled job. In Warn, the route’s existing
checks still decide whether a request succeeds.

They answer in every mode (`off`, `warn`, `enforce`), with or without scoped
sign-in, and whether or not the API contracts are installed.

## Who may read it

An administrator, and nobody else, in every mode. The router asks the Admin
parent's own administrator check again for each request, after the checks in
front of Admin have run:

| Installation | The check |
|---|---|
| Without scoped sign-in | Somebody is signed in. The stored account behind the session still has a role that opens Admin, and the session is still live (`createAdminRecheck`). A token that claims a role the account no longer has is refused. |
| With scoped sign-in | The access rules' `admin.enter` decision for the signed-in person. |

Not signed in: 401. Signed in without the right: 403. Another household than the
installation's own: 403. The check runs before the model is read. Every answer
carries `Cache-Control: no-store`.

Where the installation lets the house network itself into Admin (no
`system/auth/iam-rollout` switch, and a network role that opens Admin), that
admission does not read the model: it names people and what each holds, so it
always takes a signed-in administrator.

## Three kinds of caller

The model keeps three ways of getting access apart and never turns one into
another.

| Caller | Gets access through | The reason shown (`via`) |
|---|---|---|
| Person | Roles, and personal allow and deny, in the household access policy | `{ kind: 'role', id }`, `{ kind: 'exception', id }` (the grant's id), or `{ kind: 'group', id }` for a grant made to a group |
| Shared screen | The [areas](shared-screens.md) chosen when it was paired | `{ area, kind }`, where `kind` is `view` or `act`, and `area` is `any` for what every paired screen opens |
| Background service | Its [call list](background-services.md), which is in code | `{ entry }`, the entry as written in the list; `conditional: true` when the entry also checks what is asked for |

Three questions stay separate when you read a row:

- **Who is asking?** The effective caller: the person, screen or service whose access decides this request. A person
  signed in on a paired screen is asked about as that person, not as the screen.
- **Who holds the permission?** Everybody the policy grants it to, whether or not they ever ask.
- **Who may change it?** An administrator. Holding a permission gives no right to grant it, and administering access
  does not by itself give the permission.

This caller list shows screen areas and service calls. A scoped role on a device
or service has a separate assignment and still needs a credential for that
action and target. The service page names the file that holds its call list.

For a person the model runs `decideAccess` with the role expansion in
`roleGrants.mjs`. It assumes a signed-in account with the required proof and
uses a sample resource. A member with no account cannot appear in that list.
A grant on a named resource needs a check against that specific resource.
The summary marks person-scoped permissions with `own: true`. The relationship
and any delegation determine whose records the person may use.

The **Main permission** row shows the operation’s primary requirement. `alsoNeeds` lists
the other permissions for that exact variant, including the contract's
`additionalActions` and the `admin.enter` check on Admin requests. Each appears
once. `additionalActionConditions` gives the condition for a secondary
permission by ID. A person must hold the main permission and every mandatory
secondary permission to appear on an operation. Coverage also evaluates
conditional checks when the request facts are known. Without those facts,
the operation is unknown unless a mandatory check already rules it out.
The main permission keeps its own result.
In Warn this describes the policy. The existing request checks still decide.

For example, the map and remove variants of the device NFC request have
different main permissions. Both require `nfc.tags.read`. An ordinary tap
uses `nfc.taps.submit` subject to the phone and owner checks. Looking up a
tag first also needs `nfc.tags.read` (`tag_lookup`). This includes inspection,
running an inspected revision and reading tag details. An admin-enabled
phone can run an action sticker without read and return a generic receipt.
It refuses a fresh lookup of a non-action tag without read. The page for
`nfc.tags.read` links to all three uses under **Also needed for**.
Only the read operation counts as a primary use.

Only `protected` operations list callers. A `public` operation is open and a
`refused` one is closed; `access` says which.

### What a permission's conditions mean

A contract declares conditions on each permission. A page may state only what the
access rules check. `permissions/:id` returns them as `conditions`, beside `scope`
and `sensitive`. The compact `permission-tree` row omits empty condition fields
and omits `conditions` entirely when no fields are present.

| Field | What is checked | What may be said |
|---|---|---|
| `callerKinds` | The caller is of a listed kind. A role's pattern covers only what an account can call. | "A signed-in person", "a device" or "a service" may ask. A device is not necessarily a paired screen. |
| `surfaces` | The request came by a listed way in. | "In a browser", "by a service". |
| `proof` | The caller's own evidence (session, device or service key), then any **one** of the listed proofs. `open` counts only for a caller nobody has identified. | Join them with "or". Signing in is the ordinary requirement. |
| `scope` | `household` and `person`: the target belongs to this household. `person`: the target also has an owner. `system`: it belongs to the installation. | "About one person's records" for `person`. Never "own records only". |
| `relationship` | `subject`: the record is the caller's own, or was delegated to them. `device-owner`: the caller owns the device, or is that device. | "Their own records, or with a delegation"; "the phone's owner". |
| `authority` | `admin`: an adult administrator, or an adult whose household role covers it by a pattern. `owner`: the adult owner. | "Administrators, or a role with a pattern over it"; "the owner only". |
| `sensitive` | Never a refusal by itself. Built-in defaults and older whole-service selections leave it out, and changes under it are audited. | A flag, not a condition. |

The door into Admin, a further permission and a handler's own check belong to one
operation. A target limit belongs to one assignment.

## What it is read from

| Part | Source |
|---|---|
| Operations, views and permissions | Every installed owner's `api.contract.yml`, read for this purpose without installing it. UI views are the `spa` operations. |
| Policy and member list | The saved ones when the household has them. Otherwise the member list a migration would propose and the starter policy, exactly what [warning mode](warning-mode.md) judges by. `policySaved` and `rosterSaved` say which. Entering `warn` [saves the policy](warning-mode.md#what-it-judges-against); the member list stays with the profiles until enforcement. |
| Profile roles | Each member's profile, read as today's checks read it. |
| Screens | The pairing records, for each device that can be paired. |
| Services | `BACKGROUND_SERVICES` in `__backend/src/3_applications/auth/backgroundService.mjs`. |
| Mode and live state | `mode` and `live` are the ones [the access mode](access-mode.md) reports, read through the same runtime: `off`, `warn` or `enforce`, and the live-connection switch `on` or `off`. `liveState` is what happens to a live connection as the server runs: `enforced` when the access rules decide it, `judged` when warnings only report on it, otherwise `open`. |
| Unchecked routes | The route survey warning mode uses: routes whose handler checks its own proof (the judge marks them `unchecked`), and routes with no rule. |

A contract file that cannot be read, or that the schema refuses, is kept and
marked invalid. Its operations are listed with `invalid: true` and no callers,
`invalid` counts them, and `invalidContracts` names the file and the first
errors. Every other owner is still listed, and the server starts as usual: the
contracts are read on the first request, not at start-up.

The model is built on request and kept for five seconds. Something saved in
Admin shows at once: a published policy, a changed place and a member's saved
profile make the server forget the kept model, the policy and the member list
under it. A model that was being read during the save is answered and not kept.
A save that was refused or not written changes nothing. Only what Admin reads by
is forgotten, which includes who may publish there. The judge and the live
decisions keep times of their own.

Everything else shows after the five seconds: a new pairing or changed screen
areas, the mode, an invitation or enrolment, a changed account name, and a file
changed by hand. Until the member list is saved, somebody added or removed under
Members shows after the next start: the names come from the running configuration.

The Access pages share one read of the summary. A save has it read again once, and
with it every open part that reads the policy or its history for itself.
A 401 or 403 locks Access. Actions checks that the answer belongs to the
selected caller and current revision.

## Routes

All are `GET`, declared in `__capabilities/iam/api.contract.yml` with the
permission `access.policy.read`.

| Route | Returns |
|---|---|
| `model` | The summary, below |
| `operations?query=&channel=&limit=&offset=` | `{ total, items: [OperationRow] }`. `query` is words that must all appear; `limit` is at most 500 and 100 by default |
| `operations/:id` | `OperationRow & { permission, alsoNeeds, callers: Callers }` |
| `permission-tree` | Every permission once, for browsing as a tree, [below](#trees) |
| `operation-tree?survey=1&offset=0` | An administrator page of up to 100 observed HTTP discrepancies, described below |
| `operation-tree?channel=&query=&group=&service=&rows=&offset=` | The operations of one channel as an outline, or with `rows=1` the operations themselves, [below](#trees) |
| `coverage/:kind/:id?targetType=&targetId=` | Every permission for one person, screen or service, [below](#looking-at-one-person-screen-or-service) |
| `permissions/:id` | `{ id, label, path, serviceId, effects, scope, sensitive, defaultRoles, conditions, operations: [OperationRow & { alsoNeeds? }], alsoNeededFor: [OperationRow], roles: [{ id, how, pattern?, from? }], holders: Callers }` |
| `roles/:id` | `{ id, name, builtIn, parents, patterns: [Pattern], covers: Covers, direct, inherited: [{ id, from }], selected, denied, holders: [{ kind: 'person', id, through }] }` |
| `system` | `{ readOnly: true, services: [{ id, label, source, calls: [{ entry, conditional }] }], jobs: [{ id, name, serviceId, permission }], harnessRoles: [{ id, capability, meaning, testInstallationOnly: true, grantable: false }] }`: what runs without a person and is never given by a role |
| `principals/:kind/:id` | One person, screen or service, below. For a person, add `?sources=branch` to group permissions by source. |
| `search?query=&kind=&limit=&offset=` | `{ results: [{ kind, id, label }], total }`: one page of the matches, at most fifty, and how many match in all |
| `refusals?since=&callerKind=&callerId=&role=&group=&operation=&permission=&limit=` | [What enforcement would refuse](#what-enforcement-would-refuse), below |

An id nobody has answers 404 `{ code: 'not_found' }`. A model that cannot be
built answers 503 `{ code: 'access_model_unavailable' }`.

```
OperationRow  { id, channel, operation, serviceId, action, access, alsoNeeds?, additionalActionConditions? }
              plus invalid: true, or unchecked: true, where they apply
Callers       { people:   [{ id, via: { kind: 'role' | 'exception' | 'group', id, pattern?, from? }, own? }],
                screens:  [{ id, via: { area, kind } }],
                services: [{ id, via: { entry, conditional? } }] }
Pattern       { pattern, label, effects?, ordinary?, without?, from, inherited }
Covers        { total, sensitive, administratorLevel, apps: [{ app, serviceId, count, of }],
                withheld: { administratorOnly, ownerOnly, personal, installation, other } }
```

An operation's `id` is its `operationId` in the contract, followed by `~` and
the variant where one operation has several. `channel` is `http`, `spa`, `ws`,
`cli` or `job`. `action` is the permission's id, or null.

`operations` contains only primary uses. `alsoNeededFor` contains the other
operations that require this permission. Both arrays can be empty. Only the
primary use contributes to operation counts in the tree.

`holders` on a permission lists the people who hold it and the screens and
services that can call any of its primary operations. `how` on a role says whether
the role names the permission (`direct`), covers it by a pattern of its own or
as a built-in role (`default`), or gets it from a parent role (`inherited`).
`pattern` is the [pattern](permission-matrix.md) responsible, as people read
it, and `from` the parent role that holds it. A person's `via` carries the same
two when a role covers the permission through a pattern. `path` is what a
pattern is matched against.

A role's `patterns` are its own, then each parent's with `inherited: true` and
the parent in `from`. The owner's is `*`; an administrator's is `*` with
`without: 'owner-only'`; a member has none. `label` is the pattern as people
read it, such as `school.* (read)`. `selected` is what the role's own patterns
cover today, and `inherited` what its parents give. `covers` counts all of it:
`apps` by the owner and service that declare the permissions, with `of` the
number that service declares, and `withheld` the permissions that sit under
the role's blankets by name and that a mandatory check keeps back.
`administratorLevel` counts what the role holds that only an administrator
could use before it. `withheld.administratorOnly` is the Admin console's own
operations and the administration of access, which no pattern gives.

### Summary

```
{ mode, live, liveState, policyRevision, policySaved, rosterSaved,
  counts:  { people, screens, services, roles, permissions, apis, views },
  reasons: { people?, screens?, roles? },
  unchecked: { routes, withoutRule, withoutRuleRoutes, undeclared, undeclaredRoutes, live, reasons },
  invalid, invalidContracts: [{ owner, operations, errors }],
  apps: [{ app, grantable, prefixes: [{ pattern, serviceId, declared, grantable, administratorLevel, alsoIn? }] }],
  index: { people: [{ id, signIn, place, roleCount, personalSettingCount }],
           screens: [{ id, label, paired, areas: [{ id, act }], lastSeenAt }],
           services: [{ id, label, apiCount, lastCalledAt }],
           roles: [{ id, name?, builtIn, peopleCount, screenCount, patternCount }] } }
```

`apps` lists each app with the path prefixes that make it up: giving a role
every `pattern` listed gives it the whole app. `declared` is what the app
declares under the prefix, `grantable` what a pattern over it hands to a role,
and `alsoIn` names another owner that declares under the same prefix.

Every count is computed. One that cannot be computed is `null`, and `reasons`
holds a word for why, such as `member_list_unreadable`, `pairing_unavailable`,
`pairing_records_unreadable` or `policy_unreadable`. `screens` counts paired
screens; `index.screens` also lists the ones that could be paired. `apis` is
every valid operation that is not a view.

The index supplies enough detail to draw each list in one read. No per-row
lookup is needed.

| List | How to read a row |
| --- | --- |
| People | `place` is the highest of `owner`, `admin` and `member` on the member list, or null. `roleCount` counts distinct assigned roles apart from that place, including those given through groups. Each permission with a personal setting counts once. |
| Screens | Each area allows looking. `act: true` also allows using it. `lastSeenAt` is the paired screen's most recent sign-in or renewal. A renewal gives no evidence of a person standing at the screen. |
| Services | `apiCount` counts distinct declared HTTP operations matched by the service's call list, including conditional entries. `lastCalledAt` records a completed HTTP request with a verified service key and a matching call in Warn or enforcement. |
| Roles | People and paired screens count once per role. Screen holders require an explicit device assignment matching a paired screen. Selecting areas alone adds no role. `patternCount` includes inherited patterns shown on the role page. |

Both times are epoch milliseconds observed since this server process started.
Null means no observation is available. The five-second model cache also applies
to activity updates. The activity record stores one time per listed service in
memory. It excludes failed HTTP responses, preview checks and live sockets.

`unchecked.routes` counts distinct HTTP method and path pairs that still need the
handler's proof for at least one caller. The operation list can show multiple
commands for a single pair. Meeting routes remain on the list because the
account preview cannot verify a device credential. See [warning coverage](warning-coverage.md).
`unchecked.live` is true while `liveState` is `open`.

| Count | List | What the running server can establish |
|---|---|---|
| `unchecked.withoutRule` | `withoutRuleRoutes` | Unattributed HTTP routes for which the survey found no reviewed rule. |
| `unchecked.undeclared` | `undeclaredRoutes` | Mounted HTTP routes missing at least one declaration in the owner contracts. |

Each list contains up to 100 `{ id, method, path }` rows ordered by method and
path. A method and mounted path count once. The path is a registered pattern.
Use `id` to open an operation page only when it is present. A missing
declaration has no operation ID. Compare the full count with the list length
to see how many rows are omitted.

For surveyed routes, `selectorCount` counts affected inventory identities.
The `selectors` array lists up to 100 of them, each with `surfaceId`, `variant`,
`owner` and the matching Admin `id` when available. A route with several
affected selectors has no single top-level ID. Warnings uses this sample.

Open Actions → Review domains, scopes and discrepancies → Discrepancies
to inspect the full survey. The protected operation tree accepts `survey=1`
and a zero-based `offset`. Catalog filters do not apply to these reads.
The response contains `total`, `offset` and `discrepancies`. Advance by 100
until the number of unique identities equals `unchecked.discrepancyCount`.
Each identity includes `surfaceId`, `channel`, mounted `operation` and `variant`.
The Warnings label limit does not truncate survey patterns. If a label
contains a query, fragment or malformed pattern, the operation and ID are
null. Only the survey-local `unresolvedRoute` position groups its selectors.
Each row also gives the known owner, matching declaration ID or null, and
all applicable causes (`undeclared`, `withoutRule`, `ambiguous` or
`unboundTerminal`). A single route can span pages. Unbound terminals and
ambiguous observations have no resolved ID, including when a declaration
shares the path. Actions flags unresolved identities, unknown counts and
incomplete pages for review. Retry reads the survey again.

The declaration check matches surface, channel, mounted operation and selector
variant using the same inventory as the [contract check](../api/README.md#inventory-and-verification).
It reads all owner declarations, including those awaiting activation. The
contract check also covers static source changes and other channels.
The active server and the scoped contract-check installation can mount
different routes. For example, an unscoped provider or webhook forwarder can
handle a whole prefix. The survey counts every HTTP method the listener
accepts at that pattern, even when forwarding is idle. A scoped provider
registers the root and the nested paths separately. A declaration for one
of those paths does not cover the unscoped prefix. These counts measure
registrations. They say nothing about how often a route was used.

An unavailable survey leaves the counts and lists null. An incomplete HTTP
capture or unreadable contract leaves the declaration count and list null.
`unchecked.reasons` explains an unknown count. A measured zero has an empty list.

### One person, screen or service

```
person   { kind, id, signIn, reason?, ageClass, roles: [{ id, through }],
           profileRoles: [id] | null, decidedBy: 'profile' | 'policy',
           exceptions: [{ id, permission, effect }],
           services: [{ serviceId, permissions: [{ id, via, own? }], operations }] }
screen   { kind, id, label, paired, areas: [{ id, act }],
           services: [{ serviceId, operations: [OperationRow & { via }] }], undeclared }
service  { kind, id, label, readOnly: true, source,
           calls: [{ entry, conditional, operation }], live: { sends, hears },
           services: [{ serviceId, operations: [OperationRow & { via }] }] }
```

A person has two sets of roles, kept apart. `roles` are the access policy's: the ones
the judge reads in `warn` and the rules enforce. `profileRoles` are the "Assigned
Roles" on the member's profile, which today's checks read; `null` means they could not
be read. `decidedBy` says which of the two answers this person's requests now:
`profile` in `off` and `warn`, `policy` in `enforce`. A profile role gives nothing in
the access rules and is never listed as a role there.

A person's `operations` is the number of operations they can call in that
service. A screen's `undeclared` lists what its areas open that no contract
declares. A service call's `operation` is the declared operation's id, or null.

For a compact tree, request
`GET /api/v1/admin/access/principals/person/:id?sources=branch`.
Each service groups permissions under the source that supplied them.

```json
{
  "serviceId": "books",
  "operations": 2,
  "branches": [{
    "via": { "kind": "role", "id": "reader", "pattern": "books.*" },
    "permissions": [{ "id": "books.read" }, { "id": "books.search" }]
  }]
}
```

`via` identifies one winning source. Roles with different patterns or different
inherited origins (`from`) have separate branches. The branch names the parent
even when that parent listed the permission directly. A group or a personal
exception has its own branch. `own: true` stays on the individual permission.
Omit the query to keep the flat response with `via` on each permission.
For the changes that affected a person, role, screen or permission, see
[change history](administration.md#change-history).

### Looking at one person, screen or service

`coverage/:kind/:id` answers every permission at once for one caller. `kind` is
`person`, `screen` or `service`. `targetType=device&targetId=<id>` asks about one
target, such as one phone. Both are needed, and anything else in the query is a 400
`invalid_target`.

```
{ kind, id, target: { type, id, label?, verified } | null, policyRevision, reason,
  counts: { covered, not_covered, depends, unknown },
  permissions: [{ id, status, reason?, limits? }],
  operations:  [{ id, status, reason?, limits?, missing? }] }
```

| `status` | Meaning |
|---|---|
| `covered` | The policy gives it, once a person has signed in. |
| `not_covered` | It does not. `reason: 'explicit_denial'` is a denial that wins over a role. Without a reason, nothing gives it. |
| `depends` | It is covered for part of what was asked. `limits` names each part. |
| `unknown` | Something could not be read or verified. `reason` says what. |

| Limit | Meaning |
|---|---|
| `target` | `only` these targets, or all `except` these. `verified: false` marks one a rule names that could not be checked. |
| `owner` | Only the caller's `own` records, or only `others`. |
| `proof` | A further proof: any one of `anyOf`. |
| `check` | A check of the app's own, in `checks`. |
| `operations` | `reached` operations `of` those the permission opens. |
| `call` | The service's list has a condition on this `entry`. |

`operations` lists only those whose answer differs from their main permission's. An
operation that needs several permissions is covered with all of them, on the same
target, and `missing` names those that are not covered. Any other protected
operation answers as its main permission does. Where a permission is not covered,
neither are its operations unless listed.

The policy's own evaluator answers each case through the explanation behind
`POST /access/effective`, without assuming a proof or an example record. For a screen
or service the areas or call list are added, and a scoped role counts only with a
credential that names the same action and target. Whether a sign-in is recent enough
is decided at the request. This is what the policy says. In Warn the existing checks
decide.

Nothing here is kept. The policy, places, pairings and enrollments are read for each
request, because a pairing or a place can change without a policy revision. A change
during the read gives `unknown` with `changed_while_reading`. An unreadable member
list, or a viewer whom the policy does not let review others, gives `unknown` for
every permission and names nobody.

An installation without scoped sign-in cannot verify a phone. A role limited to one
then shows as `depends` with `verified: false`, and as `unknown` with
`target_unverified` when that phone is asked for.

### What enforcement would refuse

`refusals` reads the [warning events](warning-mode.md#for-whom) back from the log store.
It is the report the `iam-rollout.mjs report` command prints.

| Query | Keeps |
|---|---|
| `since` | The period: `90m`, `24h`, `3d`; at most `7d`, and `24h` when absent |
| `callerKind` and `callerId` | One caller. `callerKind` is `person`, `screen`, `service`, `program` or `anonymous`; the last two have no id. The ids are the ones `principals/:kind/:id` answers to. |
| `role` | Current holders of one role by its ID, as counted in the role index |
| `operation` | One operation, by the id `operations/:id` answers to |
| `permission` | One permission, by the id `permissions/:id` answers to |
| `limit` | How many kinds to list: 100 when absent, at most 500 |

```
{ available: true, since, from, until,
  total, refusals,
  classTotals: [{ classification, kinds, count }],
  kinds:   [{ count, callerKind, callerId, roles, route, operationId, permission, reason,
              classification, nextStep, screenArea, needs, apps: [..], claimedDevices: [..], policyRevision,
              firstSeen, lastSeen }],
  callers: [{ callerKind, callerId, count, kinds }],
  routes:  [{ route, operationId, permission, count, kinds }],
  notJudged: { checked, unchecked, failed, alreadyRefused, live, policyRevision, listWasFull,
               alreadyRefusedByStatus: { http401, http403, http409, other4xx, http5xx } | null,
               uncheckedRoutes: [{ route, operationId, reason, count }],
               alreadyRefusedRoutes: [{ id, method, path, count }], alreadyRefusedUnlisted,
               failedRoutes: [{ id, method, path, count }], failedUnlisted,
               summaries, firstSummary, lastSummary, gaps: [{ from, to }],
               notCovered: [..], complete } }
```

`total` is the number of kinds that match and `refusals` the requests in them; `kinds`
holds the most frequent, up to `limit`. `callers` and `routes` count every matching kind.
Those lists are sorted by count. `callerId`, `operationId`, `permission` and `roles` are null
where there is none: a caller that is not signed in or paired, a route no contract names.
`claimedDevices` are names such a caller only claimed, and `apps` the pages that asked.
Times are ISO 8601.

Each kind has a [classification](warning-mode.md#where-to-start) and a short suggestion
in `nextStep`. The four `classTotals` rows always appear in the order `identity_missing`,
`wrong_declaration`, `real_refusal`, `noise`, including zeroes. They cover all matching
kinds before the list limit. Their `kinds` add up to `total` and their `count` to `refusals`.
For example, a single listed kind with seven repeats counts as one kind and eight requests.

`uncheckedRoutes` separates requests and messages by route and [reason](warning-mode.md#what-the-summary-counts).
A live message has no route or operation ID. A null reason means the event predates
reason logging. Use both route and reason to identify a row. The count for
`missed_start` is separate from messages checked by their connection.

`alreadyRefusedRoutes` reports requests a matched route answered with HTTP
400 or higher. `failedRoutes` reports errors in the access judge. Both list
up to 100 HTTP patterns with the largest recorded counts first. The matching
`Unlisted` field counts all requests outside that list, including old summaries
without API details, live failures and overflow. It is null if no summary
counted that outcome. A refusal before a route is reached remains outside
these figures. See [warning mode](warning-mode.md).

`alreadyRefusedByStatus` describes HTTP responses from matched routes before
Warn could compare the request. Only an unfiltered household report can
supply the breakdown. Each summary must record five nonnegative integer
counts that add up to its own `alreadyRefused` total. The breakdown is
`null` if the report has no summaries, gaps, truncated data, missing or
inconsistent counts, or totals outside the safe integer range. A filter
for a person, service, role, group, operation or permission also yields
`null`. The Warnings page reads the household figures separately.

`notJudged` always covers the whole house for the period, whatever is kept. Its counts are
summed over the period's summaries; `live` and `policyRevision` are the latest summary's.
`alreadyRefused`, `live` and `policyRevision` are null when no summary in the period
carried them. `gaps` are stretches of more than 25 minutes with no summary. `notCovered`
names what warning mode never looks at. `complete` is false when the log store returned
fewer rows than it holds, so the counts are low.

When the log store cannot be read the answer is still 200, so the page can say so and show
everything else:

```
{ available: false, reason, since, total: 0, refusals: 0, kinds: [], callers: [], routes: [], notJudged: null }
```

`reason` is `log_store_not_configured` (no `DAYSIDE_LOGSTORE` and no `logging.remoteSink`, or an address that is not one),
`log_store_unreachable`, or `report_failed`. A period that is not one answers 400
`{ code: 'invalid_period' }`, a `callerKind` that is not one 400 `{ code:
'invalid_caller_kind' }`.

For example, `GET /api/v1/admin/access/refusals?role=teacher&since=24h` shows the
last day of warnings for today's teachers. A person can hold the role through
membership or an assignment, including a group. A screen must be paired and
explicitly assigned the role. A service with the same ID has its own identity.
The recorded `roles` field describes the event and does not select the rows.

Use `?group=policy.helpers` to see requests from the active people in that
saved policy group today. A change in membership changes the next answer,
even for older requests. A group can have members before it has a role.
Screens and services with matching IDs are excluded. An empty group selects
nobody. Unknown groups return 404 `not_found`. A malformed or repeated group
ID, or combining `group` and `role`, returns 400 `invalid_group`.

The server shares the raw events for a period for thirty seconds. Each request
with a role or group filter refreshes the membership model immediately.
The server applies every filter before counting or limiting rows.
An empty role returns zero matches. The `notJudged` summary still describes the
household for that period. A blank, repeated or overlong `role` (more than 200
characters) returns 400 `invalid_role`, an unknown role returns 404 `not_found`,
and unavailable membership or assignment data returns 503 `access_model_unavailable`.

### Search

Words must all appear in the id, the label, or (for an operation) its
permission. An exact id comes first, then what starts with the words, then
what contains them. `kind` is `person`, `screen`, `service`, `role`,
`permission`, `operation` or `view`; with a `kind` and no words it lists that
kind. `offset` and `limit` choose the page; `total` counts every match.

### Trees

The permission and operation trees share a first level. Actions uses these
groups to organize the catalog.

| Group | Holds |
|---|---|
| An app domain (`games`, `household`, `learning`, `media`, `money`, `personal`, `wellness`) | What a contract under `__app_modules/<domain>/<app>/` declares. The group is the directory, and its label is the directory's name. |
| `services`, "Shared services" | What `__capabilities/*` declares for no app |
| `core`, "Station core" | What `__backend` and `frontend` declare for no app |
| `tools`, "Command-line tools" | What `tools` declares for no app |

A shared contract declares some permissions for an app's service (the
command-line tools' `cli.health.*`, the server's `fitness.*`). Those follow the
service to its domain: a `serviceId` that an app contract uses, or that names a
domain or an app that has a contract, places the permission there. A service two domains
both declare stays where it is declared. Nothing is listed by hand:
`accessGroups.mjs` reads the contracts it is given, and a new domain directory
is a new group.

```
permission-tree
  { policyRevision,   // same nullable revision as the summary
    groups: [{ id, label, kind: 'apps' | 'shared', permissions }],
    permissions: [{ id, label, path, group, serviceId, effects, scope, sensitive, defaultRoles,
                    conditions?,
                    operations,                       // how many operations need it
                    roles: [{ id, how, pattern?, from? }],   // as on permissions/:id
                    exceptions: { allow, deny },      // personal grants
                    extra,                            // operations always needing a further permission
                    conditionalExtra?,                // operations needing a further permission in some cases
                    limited,                          // assignments bound to one target
                    holders: { people, screens, services } }],
    reasons: { people?, roles?, screens? } }
```

An operation with both kinds of secondary check contributes once to each
count. The Extra rules filter includes both kinds.

`holders.people` is null when there is no member list or no policy, and
`holders.screens` when pairing cannot be read. `roles`, `exceptions` and `limited`
are null when the policy cannot be read; an empty `roles` means no role gives it.
`label` is the contract's plain name, and null only for a contract the check refused. `reasons` says why. Groups with
nothing in them are left out.

```
operation-tree?channel=http
  { total, groups: [{ id, label, kind, operations, services: [{ id, operations, item? }] }] }
operation-tree?channel=http&rows=1&group=wellness&service=fitness
  { total, items: [OperationRow & { owner, group, area, alsoNeeds? }] }      // at most 1,000
```

With `rows=1`, the zero-based `offset` applies after filtering. Each channel
returns up to 1,000 entries per request. Advance by the number returned until
the total is reached. Each entry includes the declaring contract owner.
Actions checks totals and unique variant IDs before offering scope counts.
Its domain outline selects a branch. The separate domain and scope list
counts each variant once by its primary permission, across all domains by
default. Discrepancies there describe only the current Admin model and route
survey. Deployment and publication comparisons require the offline inventory.

`operation-tree?channel=spa&rows=1` starts the list of pages. `access` is the class
the contract declares, also where a public or refused page names an action. The roles
that open a protected page are those of its `action` in `permission-tree`.

`channel` is `http` (the default), `spa` for UI views, `ws`, `cli` or `job`.
`query` narrows either answer by words. An operation's `area` is the service it
is listed under: the service of the permission it needs. An API (`http`) that
needs none is under the first part of its path; a live message, command or job
that needs none is under its owner. A UI view is under the first part of its
address when that names an app (`/fitness/...` is under Wellness); otherwise it
follows its permission to that permission's app (`/budget` is under Money,
finance). A view no app claims is under the first part of its address
(`admin`), or its kind (`screen-app`). `query` looks at the id, the operation, the permission and the
area. A service with one operation
carries it as `item`, so it can be shown without being opened.

## Code

| File | Holds |
|---|---|
| `__capabilities/iam/server/application/AccessModel.mjs` | The model. Pure: everything it reads is handed in. |
| `__capabilities/iam/server/application/AccessCoverage.mjs` | Sums up the evaluator's decisions about one caller. `Administration.mjs` asks for them. |
| `__capabilities/iam/server/application/accessGroups.mjs` | Which group a contract's permissions and operations are browsed under |
| `__capabilities/iam/server/api/accessModel.mjs` | The router. |
| `__backend/src/5_composition/access/accessModelSources.mjs` | Reads the contracts, policy, member list, pairings, service lists and switches, and holds the administrator check. |
| `__backend/src/3_applications/auth/warningReport.mjs` | The report of would-be refusals. Pure: the events are handed in. |
| `__backend/src/1_adapters/auth/LogStoreAccessWarningSource.mjs` | Reads the warning events from the log store. |
| `__backend/src/5_composition/access/accessWarningReport.mjs` | Finds the log store and answers `refusals` without ever throwing. |

`app.mjs` mounts the router on the Admin parent at `/access`, in front of the
policy routes described in [administration](administration.md). It answers its
own twelve paths and passes every other request on to them.

## The Access view in Admin

`/admin/access` is under HOUSEHOLD in the Admin menu, for every administrator
in every mode. It reads the routes above, and edits the household policy
through the [policy operations](administration.md#policy-operations).

| Address | Shows |
|---|---|
| `/admin/access` | Overview with the [mode](access-mode.md), search and links to the lists |
| `/admin/access/people`, `/admin/access/screens`, `/admin/access/services` | People and their groups, shared screens and services |
| `/admin/access/people#groups`, `/admin/access/groups/new`, `/admin/access/group/<id>` | [Create a group, manage membership and roles](administration.md#managing-policy-groups), or read a group’s changes and warnings |
| `/admin/access/actions` | [Actions](#actions-in-admin) with permissions, APIs, pages and roles |
| `/admin/access/permissions`, `/admin/access/apis`, `/admin/access/views` | Actions with **All**, **APIs** or **Pages** selected |
| `/admin/access/roles` | Actions with **All roles** selected |
| `/admin/access/warnings` | [Warnings and coverage](#what-enforce-would-refuse-in-admin) for the selected period |
| `/admin/access/operation/<id>` | Actions with the exact entry, its requirements, callers and warnings |
| `/admin/access/permission/<id>` | Actions with the permission, its sources, primary uses and extra checks |
| `/admin/access/role/<id>` | Actions with the role, its sources, limits and holders |
| `/admin/access/person/<id>`, `/admin/access/screen/<id>`, `/admin/access/service/<id>` | How the person, screen or service gets access, its warnings and what it can do in each service |
| `/admin/access/roles/new`, `/admin/access/new-role` | Actions with the new role editor |
| `/admin/access/history` | Every saved revision of the policy, and the way back to one |
| `/admin/access/system` | What runs without a person, read-only: the services' call lists, the scheduled jobs and the test roles |
| Any other address under `/admin/access/` | A not-found state inside the view, with a link to the search |

### Actions in Admin

Use **All** to search for a permission by name or ID. Open it to see
**Roles that give it** and the entries that use it. **Extra rules** includes
both mandatory and conditional checks. Under **APIs**, choose the type
and search by address. HTTP methods sharing a path keep their own permissions
and variants. **Pages** shows browser entries and their opening rules.
**Open pages** takes you to the page list. The [groups](#trees) come from the
server. Station core and Shared services appear first.

**Looking at → All roles** includes unused roles. The **Actions** column
counts the role definition, including what it inherits. Group counts also
include separate grants to the role. Selecting a role changes the view only.

Choose a person, screen or service under **Looking at** to check the
[saved policy](#looking-at-one-person-screen-or-service). Choose **Target**
or choose **Check a different target**, enter the type and ID and select
**Check target**. The station checks one caller and target at a time. **Depends** shows the limits. Missing,
partial or stale answers leave affected results **Unknown**. Use **Retry**
when offered. A verified target still needs any proof the request requires.

[The catalog reader](../../../frontend/src/modules/Admin/Access/useActionCatalog.js)
matches the summary and permission tree by policy revision, checks the
operation batches and joins by exact IDs. It reads HTTP entries by group
or service and the other channels separately. One coverage read supplies
the selected caller’s results. The role list has its own **Filter roles** search. Browser
**Back** restores the filter, branch, focus and scroll position.

The [link reader](../../../frontend/src/modules/Admin/Access/actionMapLinks.js)
also accepts `role`, `permission` and `operation` as list addresses under
`/admin/access/`. Bookmarks keep `q`, `at`, `show`, `type`, `edit=1` and
`give` where applicable. Overview links such as `/admin/access?kind=view&q=admin`
open the matching selection. Encode each complete ID once, including any
`~variant`. For example, `/admin/access/operation/nfc.household~map` opens
the map command. The Actions query form is
`/admin/access/actions?mode=apis&operation=nfc.household%7Emap`.

People and services request their list details alongside the summary. People
and groups on one list share a policy read. Role and group names from the policy appear only alongside the matching summary
revision. If the two answers differ, the page asks for the older one once.
If they still differ, **Retry** reads both together. An unavailable group
list and a revision mismatch have separate messages. A refused read still
engages the Access lock, and handing over the household stops the reads.

### What Enforce would refuse, in Admin

**Warnings** reads [the refusals report](#what-enforcement-would-refuse)
for 24 hours, 3 days or 7 days. Filter by who asked, the API or the kind
of warning. The address preserves these choices in `since`,
`who`, `api` and `class`. The list shows up to 500 kinds of warning with the
reason, count, and first and last times seen. A person's, screen's or
service's page asks with `callerKind` and `callerId`. The other detail pages
use `operation`, `permission`, `role` or `group`. A group's report uses its
current membership, even for earlier requests.

**Not covered** always describes the whole household for the chosen period,
even with filters on the warning list. Follow the count for
**No separate Warn decision** to see totals by API and reason. A route may check
access itself, a live connection may check once for its messages, or the log may have no
record of the connection opening. Some internal messages need no opening
connection. **Reason not recorded** means the entry has no reason field.
**Reason not known** means a reason was recorded but could not be classified.

The page also distinguishes requests already refused by a route from errors
during the access check. A gap in the summary leaves coverage unknown for
that interval. The report marks when its list of kinds is full or the log
store returned a partial answer. If the log store is unavailable, the page
explains which figures it could not read. Earlier warnings remain visible in Off.

When you publish a change on a person’s page, the page refreshes the report
immediately and twice more over seventy seconds. The server caches it for
thirty seconds. Earlier warnings keep their last-seen times. Check the policy
revision on the warning before deciding whether the change worked.

### Editing

The editor reads `GET /api/v1/admin/access`. Review the proposed change
and who gains or loses each permission before publishing. The preview
supplies `diff` and `changes`. After publication, Actions refreshes the
summary, policy and selected role or caller.

| Page | What is edited |
|---|---|
| Person | Give a custom role, take an assigned one away, leave a policy group that gives a role (`saveGroup`), and a personal allow or deny where the policy read marks the permission `editable`. The profile's Assigned Roles are shown beside the policy's roles with which of the two decides (`decidedBy`). |
| Role | Edit a custom role’s name, parent roles, patterns and content limits. Retire it when nobody holds it and no role inherits from it. Built-in definitions are read-only. If a group holds a built-in role and you can change the policy, open the role in **Actions**, choose **Edit** and select **Remove** beside the group under **Made of**. Review the assignment removal (`revoke`) before publishing. |
| Group | Create a group or change its membership with `saveGroup`. Assign or remove a role in a separate policy revision. |
| Shared screen | Its areas, through the [pairing routes](shared-screens.md#pair-a-screen-with-a-code), not the policy. |
| New role | The id is made from the name and never collides with an existing role. |
| History | Go back to any revision but the current one, through the same preview and publish. |

The editors stay on the page, switched off, with the reason, when the policy
cannot be changed: the mode is `off`, `warn` has not saved the policy yet, the
sign-in cannot change it, or the policy could not be read. What the server will
not do is said where the control is: an administrator's own page, a person who
is not an adult with an account, a role with a permission bound to one device.
A `409` reads the policy again and says so; `403` and `503` say what was not
saved. A background service has nothing to edit here.

**Patterns.** A role is saved with the [patterns](permission-matrix.md) it
holds (`patterns: ['school.*', { pattern: 'media.*', effects: ['read'] }]`).
The preview's `diff.roleChanges[].addedPatterns` and `removedPatterns` say, for
each, what it covers today by service (`covers`). The `text` explains whether
the selection reaches future matching actions or names just one permission.
`added` and `removed` list the
permissions the role gains and loses. A whole-service selection saved earlier
is shown as an ordinary-only pattern.

**Content limits.** The role's page lists the [limits](content-limits.md) in
force and whether each is set on the role or comes from a parent. The form
sets them, lifts a parent's, and says when two parent roles disagree before
the server refuses the role. A change of limits moves no permission, so the
review names the role's holders from the policy read, and the roles that
inherit the change. Without scoped sign-in the limits are saved and hide
nothing; the page and the review say so.

**A shared screen's areas.** The screen's page reads the pairing record
(`POST /api/v1/admin/access/workloads/screens`) and changes the areas with
`POST …/workloads/areas` and the record's version. There is no server preview:
the review is the difference between the areas, with the number of APIs the
screen can call today that a removed area closes. A `409` reads the record
again. The control is switched off, with the reason, in `off`, for a screen
that is not paired, and for a sign-in the pairing routes refuse. Pairing,
replacing and unpairing stay on the Screens page, which the page links to.

On a station without scoped sign-in, `/admin/household/access` and
`/admin/developer/api-explorer` lead here. With it, the role editors and the
API Explorer open at those addresses. Actions links to Explorer only for an
eligible HTTP entry whose ID, method, path and permission match the viewer’s
filtered catalog. The link uses `?operation=<id>` with the whole encoded ID.
For example, `tags/one%2F~wide` becomes `tags%2Fone%252F~wide`. Opening the
link selects that variant without submitting a request.
