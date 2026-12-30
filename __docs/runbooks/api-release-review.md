# API release review

Prepare a fresh private directory on a clean Linux checkout of the candidate SHA.
Rebuild the frontend there. Use the API contract CI producers and
`node scripts/access/operation-evidence.mjs "$reports"` at that same revision.
Retain their inputs and outputs. The index can have missing mounted observations
even when its process exits successfully. Negative fixtures can log invalid
input or unavailable stores. Check the test results and recorded outcomes
before treating those messages as expected.

Run the following separately from differential tests, with Playwright Chromium
installed. The shell variable `reports` points to the private report directory.
Keep the state file outside published evidence. It contains synthetic credentials.

```sh
node scripts/access/e2e/serve.mjs --state "$reports/state.json"
```

Wait for the ready message. In a second shell, with the same directory variable,
run the walk. The final argument is an optional private screenshot directory.
The server records its revision and installed build before boot and checks
them again at readiness. The walk checks both before signing in and before
writing evidence. Restart the server after a checkout change or rebuild.
Stop the server with Ctrl-C when the walk finishes.

```sh
node scripts/access/e2e/release-walk.mjs "$reports/state.json" "$reports/api-release-walk.json" "$reports/shots"
node scripts/access/release-review.mjs "$reports"
```

The walk signs into a disposable household and uses read probes. Its process
success means capture finished. Inspect `api-release-review.json` for results.
The review command exits 1 because it cannot supply human decisions or deployment
evidence. Missing files, partial surveys, filter identity mismatches, unresolved
tests and stale revisions remain open. The report compares the whole Admin
catalog, including absent mounts. For a variant, follow its exact ID under
`owners` in `api-evidence.json` to see expected and observed tests. Use the
same ID in `api-reconciliation.json` for each assembly's installation, binding,
Admin and publication state and in `api-reference-links.json` for documentation.
The trace samples include the NFC selector and a conditional NFC lookup tested
in an isolated enforced composition. Browser visibility alone cannot prove enforcement.

## Private exit record

Keep the generated packet unchanged. Attach a dated decision record and link the
eight results to the release review. Identify an individual owner per group and
a reviewer. Record the UTC review time, SHA, deployed build and name, assembly,
enabled services, aliases and capture time. Verify the build provenance separately.
Record each affected variant ID, test ID, expected and actual outcome, owner
disposition and retest link. For exceptions include rationale, named approver,
follow-up and review date. Keep absent evidence open.

On the authorized deployment, repeat read-only navigation through Personal and
all-domain scopes and inspect every channel and sample link. Compare the full
survey with the installed inventory, including routes that check themselves.
Resolve truncated reports from the complete survey. Check deployment logs with
`_time:24h AND ("access.contracts.undeclared_routes" OR "access.contracts.not_installed")`.
An empty query alone cannot prove coverage. Attach evidence of unchanged grants
and personal records. Keep conditional and mutating exercises in controlled
synthetic assemblies. Record residual risks, retest all fixes at the candidate
SHA and block approval until every discrepancy has a disposition and all
required evidence and named decisions are present.

### Interpreting the disposable household

The browser uses the pre-promotion household from `serve.mjs`. Keep this
survey separate from the scoped installed union. Before promotion, the dev
proxy can answer on four webhook prefixes and media passthroughs can mount
without scoped dispatch bindings. The survey expands each terminal across
Node request methods except CONNECT. An unbound prefix has no proved
equivalence to a scoped declaration, even when their paths look similar.
Warnings returns a sample of up to 100 routes per list. The release walk
reads every protected selector page and visits every HTTP discrepancy page
in Actions. Compare the rendered identities with the authorized survey,
including unknown owners and unresolved selectors. Check distinct route
counts separately for each cause. Missing pages, duplicate identities,
ambiguous bindings and all outstanding discrepancies block approval. Never
infer IDs from the first page or mark a prefix cleared by the scoped assembly.
