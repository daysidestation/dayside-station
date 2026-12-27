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
# The whole installed-contract comparison (`npm run api:contracts:ci`) needs a
# disposable installation and a built frontend, minutes on a busy host, so it
# stays in CI.
set -u

files=$(cat)
[ -n "$files" ] || exit 0
vitest=node_modules/vitest/vitest.mjs
if [ ! -f "$vitest" ]; then
  echo "pre-push: vitest is not installed here, so the device and contract preflight was skipped." >&2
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
owners=$(printf '%s\n' "$files" | grep -E '(^|/)api\.contract\.(yml|test\.mjs)$|/server/|^__backend/src/(4_api|5_composition/access)/' | while read -r path; do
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

if [ "$failed" != 0 ]; then
  printf '\n\033[1;31mPUSH BLOCKED\033[0m — the checks above fail in CI too. Fix them, then push again.\n\n' >&2
  exit 1
fi
exit 0
