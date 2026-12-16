# Household access rollout

Keep each surface in observation until the owner has approved its policy and the installed preview reports readiness. A passing synthetic suite does not establish installed coverage.

## Prepare the rehearsal

1. Use a temporary two-household installation. Give people in different households overlapping names and separate accounts. Record the installed build digest and the expected household for each HTTPS origin.
2. Configure scoped sessions under `iam.households.<id>.sessions` in the external auth configuration. For an approved rehearsal set `iam.factors.enabled` to true, use an absolute private `directory` outside the synced data tree, and map each exact HTTPS origin to its own hostname in `iam.factors.origins`. The SQLite database contains verifier material including TOTP secrets. Restrict it to the service account.
3. The optional local operator requires `DAYSIDE_LOCAL_OPERATOR_ENABLED=1`, a numeric loopback HTTP origin with an explicit port in `DAYSIDE_OPERATOR_URL`, and an owner-only key file outside synced storage in `DAYSIDE_OPERATOR_KEY_FILE`. Never proxy this listener. Configure `DAYSIDE_LOGSTORE` and `DAYSIDE_ACCESS_EVIDENCE` for observed traffic and caller registration.
4. Use the CLI on the operator host. Keep one-use claims out of logs and tickets. Verify enrollment and subsequent sign-in for the intended adult. Try a different household and confirm no protected effect. Rehearse lost-factor recovery with a disposable owner, checking that older sessions lose access across households. Recovery invalidates the existing factor. The current implementation stores one factor per account, so a passkey for one RP ID cannot cover another.

## Preview and verify

Run the read-only preview separately for each household and surface. Substitute the actual household ID and repeat for `finance-household`.

```sh
node tools/cli/identity-access.cli.mjs preview --household example --surface admin
```

Exit code 2 means the preview found blockers. Exit code 1 means the request failed. Inspect the household's private `auth/access-acceptance` record, the mounted operation inventory and seven complete days of ingress observations. Resolve every unmapped host, unknown caller, credential gap, membership conflict and missing rehearsal. An empty runtime capture cannot authorize promotion.

The acceptance record uses schema `household-access-acceptance/v1`. Each decision includes a choice and revision. Record the browser owner and surface rehearsal outcomes against the installed source digest. When the owner requires a second factor, the matching `factor-admin` or `factor-finance` rehearsal also needs the owner person ID, current factor revision, origin map and timestamp in milliseconds. Rehearse again after a build, factor or mapping change. This implementation expires factor evidence after seven days.

## Controlled activation and rollback

Only after installed acceptance and authorization, use the preview's current revision and source digest with the same household and surface. Recheck the intended adult, an unauthorized caller and a different household after restart. Inspect the backing data and downstream effects. Keep claims, cookies, keys and authenticator secrets out of the evidence.

```sh
node tools/cli/identity-access.cli.mjs activate --household example --surface admin --revision "$REVISION" --source-digest "$DIGEST"
node tools/cli/identity-access.cli.mjs preview --household example --surface admin
```

If access must be withdrawn, use the latest revision from a fresh preview. Rollback closes the affected operation. Verify that anonymous requests remain refused and the other household is unchanged.

```sh
node tools/cli/identity-access.cli.mjs rollback --household example --surface admin --revision "$LATEST_REVISION"
```
