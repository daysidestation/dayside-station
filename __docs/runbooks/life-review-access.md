# Carry forward access to private Life reviews

Prepare this proposal before deploying the [review permission split](../reference/life/review.md#review-permissions)
to an enforcing household. The steps below read policy metadata only. They
leave every grant and review unchanged.

## Find people affected

1. In **Admin → Access → Actions**, choose the intended household. Check
   [the access model](../reference/iam/access-model.md#routes) with
   `GET /api/v1/admin/access/model`. Record the mode and `policyRevision`
   privately. Check that `policySaved` and `rosterSaved` are true. If either is
   false, the model can show a proposed policy or roster. Resolve that
   separately before treating anyone as an existing holder.
2. Inspect `life.history` and `life.write` for each active member who wants to
   keep using reviews. Check the person's **own** account and household,
   including the source of each grant. The read-only
   `GET /api/v1/admin/access/permissions/{id}` shows `holders.people` with
   `own: true`. The model uses a sample target. Verify target-specific
   decisions against the actual person in the reviewed policy. Exclude
   guardians acting for someone else, screens, services and inactive accounts.
3. Compare the saved grants, denials, installation limits and change history
   with the effective decisions. A revoked grant, a conflict, an uncertain
   account match or an unavailable policy needs separate review. Leave those
   cases out. Never restore an earlier grant from history.

## Decide what to propose

Previously, listing reviews and checking follow-ups required `life.history`.
Opening the full text required `life.write` because its ID travels in a POST
body. The new read permission combines those abilities.

| Previous effective self access | Proposal |
| --- | --- |
| Both permissions, member wants to read | `life.reviews.read` only |
| Both permissions, member wants to continue writing | `life.reviews.read` and `life.reviews.write` |
| Only one permission | No automatic equivalent. Adding read would expose a previously unavailable operation. Obtain a separate access decision. |
| Neither permission, no request or unresolved restriction | No additions |

Keep a private list of the approved accounts, their existing sources and the
requested actions. Compare it with any current grants for the two new actions.
Skip grants already effective. Preserve denials. A direct allow can outrank a
role or group restriction, so leave any conflicting row for separate review.

Example proposal for one synthetic account. Include the second row only for
a member who chose to write. Use unique grant IDs, the verified account ID and
the matching person ID from the same household.

```yaml
- id: review-example-read
  grantee: { kind: account, id: account-a }
  resource: { type: person, id: person-a }
  scope: self
  action: life.reviews.read
  effect: allow
- id: review-example-write
  grantee: { kind: account, id: account-a }
  resource: { type: person, id: person-a }
  scope: self
  action: life.reviews.write
  effect: allow
```

## Check the proposal before rollout

- Keep the household's existing policy intact. The example contains only
  proposed additions. [Role patterns](../reference/iam/permission-matrix.md)
  exclude person permissions. The Actions page can inspect these permissions
  but its generic editor cannot publish these grants. The starter policy
  omits them too.
- Rehearse the proposed changes in an isolated household with synthetic
  accounts. Check that read alone can list and open a review and gets 403 on
  save. Both grants should allow saving and reopening. Revoking either must
  stop the corresponding operation. Check that nobody else gains access and
  that plan and log permissions stay unchanged.
- Give the reviewed proposal and expected revision to the installation's
  authorized policy maintainer. Publication is a separate operation through
  the [server's revision-checked policy writer](../../__backend/src/1_adapters/auth/YamlAccessPolicyStore.mjs).
  Do not edit the live policy file. If the revision, membership or approval
  changes, repeat the comparison. If the installation has no authorized way
  to publish these rows, hold the enforcing rollout.
- Confirm each requested workflow with the account holder before cutover.
  In [warning mode](../reference/iam/warning-mode.md), inspect the refusal
  report too. A successful request alone cannot establish enforced access.
  For rollback, review removal of only the newly added grant IDs. Revisit the
  direct review grants whenever the original Life access is withdrawn, since
  later plan or log changes leave review permissions independent.
