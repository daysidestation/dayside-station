#!/bin/sh
# Run, before a push, the cheap checks whose failure would otherwise arrive as a
# "Run failed" mail from the Architecture workflow a few minutes later.
#
# Reads the pushed commits' changed paths on stdin, one per line.
#
#   1. Device inputs and fixed registrations (cutover + parity, about 3 s):
#      a reviewed fingerprint goes stale whenever a mapped source file changes.
#      This failed 31 runs on 2026-12-25 before anyone saw it locally.
#   2. The nearest owner contract test for a declaration, server implementation
#      or contract test. The backend mounts routes and binds their permissions
#      under src. Other owners use a server directory.
#
#   3. The public-tree audit (3 s), and the count of 401/403 answers outside the
#      access layer (audit-access-refusals.mjs, 1 s).
#   4. For a server, CLI or contract change: the contract tests that count and
#      call every operation (25 s), and the comparison of a disposable
#      installation with the contracts (35 s, see installed-contracts.sh). These
#      two sent most of the failure mails of 2026-12-28 and 29. $PREFLIGHT_BASE
#      names the commit already published.
#
# Browser rows of the comparison and the warning comparison
# (`npm run access:differential`) stay in CI.
set -u

files=$(cat)
# A push hook inherits GIT_DIR. Tests that build their own repository would use this one.
unset $(git rev-parse --local-env-vars 2>/dev/null)
[ -n "$files" ] || exit 0
vitest=node_modules/vitest/vitest.mjs
if [ ! -f "$vitest" ]; then
  echo "pre-push: vitest is not installed here, so the device and contract preflight was skipped." >&2
  exit 0
fi

# A push that lost the race to another one comes back minutes later with the same
# files. What passed in the last hour is not run again; CI still runs it all.
passed=$(git rev-parse --git-path ci-preflight-passed 2>/dev/null)
key=$({ printf '%s\n' "$files"; cat "$0" "$(dirname "$0")/installed-contracts.sh" 2>/dev/null
  printf '%s\n' "$files" | while read -r path; do [ ! -f "$path" ] || git hash-object "$path"; done; } | git hash-object --stdin 2>/dev/null)
if [ -n "$key" ] && [ -n "$passed" ] && [ -n "$(find "$passed" -mmin -60 2>/dev/null)" ] && [ "$(cat "$passed")" = "$key" ]; then
  echo "pre-push: these same files passed within the last hour; not run again"
  exit 0
fi

failed=0
run() {
  label="$1"; shift
  log=$(mktemp)
  if nice -n 10 node "$vitest" run "$@" >"$log" 2>&1; then
    echo "pre-push: $label passed"
  else
    failed=1
    printf '\n── pre-push: %s FAILED ──\n' "$label" >&2
    grep -vE 'generated-assets|^\s+- |flag-icons|Icon and flag' "$log" | tail -n 60 >&2
  fi
  rm -f "$log"
}

code=$(printf '%s\n' "$files" | grep -vE '^(__docs/|docs/)|\.md$' || true)
if [ -n "$code" ] && [ -f tests/unit/device/parity.test.mjs ]; then
  # --dir keeps the run to this checkout's own copies. A bare path is a filter,
  # and it also matches the copies inside linked worktrees (.worktrees/<name>),
  # which belong to other branches.
  run "device inputs and fixed registrations" --environment node --dir tests/unit/device \
    tests/unit/device/cutover.test.mjs tests/unit/device/parity.test.mjs
fi

config=tests/_infrastructure/config/vitest.config.mjs
owners=$(printf '%s\n' "$files" | grep -E '(^|/)api\.contract\.(yml|test\.mjs)$|/server/|^tools/cli/|^__backend/src/(4_api|5_composition/access)/' | while read -r path; do
  dir=$(dirname "$path")
  while [ "$dir" != . ] && [ "$dir" != / ]; do
    if [ -f "$dir/api.contract.test.mjs" ]; then echo "$dir/api.contract.test.mjs"; break; fi
    dir=$(dirname "$dir")
  done
done | sort -u)
shared=$(printf '%s\n' "$files" | grep -E '^(scripts/access/|tests/_lib/api-contract/)' || true)
[ -z "$shared" ] || [ ! -f scripts/access/check-api-contracts.test.mjs ] || owners="scripts/access/check-api-contracts.test.mjs
$owners"
owners=$(printf '%s\n' "$owners" | grep -v '^$' || true)
if [ -n "$owners" ] && [ -f "$config" ]; then
  count=$(printf '%s\n' "$owners" | wc -l)
  if [ "$count" -gt 12 ]; then
    echo "pre-push: $count owner contract tests are in this push; running the first 12, CI runs them all." >&2
    owners=$(printf '%s\n' "$owners" | head -n 12)
  fi
  # shellcheck disable=SC2086
  run "API contract tests ($count)" --config "$config" $owners
fi

if [ -f tools/scripts/audit-public-tree.mjs ] && grep -q '"audit:public"' package.json 2>/dev/null; then
  if out=$(npm run -s audit:public 2>&1); then echo "pre-push: public-tree audit passed"
  else failed=1; printf '\n── pre-push: public-tree audit FAILED ──\n%s\n' "$(printf '%s\n' "$out" | tail -n 20)" >&2; fi
fi

if [ -f tools/scripts/audit-access-refusals.mjs ]; then
  if out=$(node tools/scripts/audit-access-refusals.mjs 2>&1); then echo "pre-push: access refusals passed"
  else failed=1; printf '\n── pre-push: a route refuses callers by itself ──\n%s\n' "$(printf '%s\n' "$out" | tail -n 20)" >&2; fi
fi

server=$(printf '%s\n' "$files" | grep -E '^__backend/|/server/|/cli/|(^|/)api\.contract\.yml$|^(scripts/access|shared/contracts|tools/cli|tests/isolated/composition)/' | grep -vE '\.md$' || true)
if [ -n "$server" ] && [ -f "$config" ]; then
  suites=$(git ls-files 'tests/isolated/composition/*.test.mjs' | grep -E 'Contract|iam|nfc|otp|phoneNfc|zoomJoin')
  drift=$(git ls-files tests/isolated/api/access/scopedCli.test.mjs scripts/access/check-api-contracts.test.mjs scripts/access/api-inventory.test.mjs)
  # shellcheck disable=SC2086
  [ -z "$suites$drift" ] || run "installed operation tests" --config "$config" $suites $drift
  # It boots a sandboxed installation, which only Linux can do.
  if [ "$(uname)" = Linux ] && [ -f tests/isolated/api/access/warningMode.test.mjs ]; then
    run "warning mode in a booted house" --config "$config" --project=installed-access tests/isolated/api/access/warningMode.test.mjs
  fi
  installed=$(dirname "$0")/installed-contracts.sh
  if [ -x "$installed" ] && [ -n "${PREFLIGHT_BASE:-}" ]; then
    if "$installed" "$PREFLIGHT_BASE"; then echo "pre-push: installed contract comparison passed"
    else failed=1; printf '\n── pre-push: installed contract comparison FAILED ──\n' >&2; fi
  fi
fi

# Three minutes, and only the push check and the baseline comparison can break it.
tooling=$(printf '%s\n' "$files" | grep -E '^(tools/scripts/git-hooks/|scripts/access/(check-contract-baseline|contract-baseline|check-api-contracts))' || true)
if [ -n "$tooling" ] && [ -f "$config" ] && [ -f scripts/access/check-contract-baseline.test.mjs ]; then
  run "push check and baseline tests" --config "$config" scripts/access/check-contract-baseline.test.mjs
fi

if [ "$failed" != 0 ]; then
  printf '\n\033[1;31mPUSH BLOCKED\033[0m — the checks above fail in CI too. Fix them, then push again.\n\n' >&2
  exit 1
fi
[ -z "$key" ] || [ -z "$passed" ] || printf '%s\n' "$key" > "$passed"
exit 0
