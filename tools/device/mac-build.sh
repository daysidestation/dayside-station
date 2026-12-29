#!/usr/bin/env bash
# Run the public Mac samples in mac-builds.yml and answer for them here.
#
# GitHub drops a Mac job it cannot place within about 15 minutes and calls the
# run failed, with nothing built. That is not news about the commit. Such a run
# is asked for again; if no Mac turns up, this ends with a warning. A Mac that
# did start and failed still fails the push.
#   MAC_TARGETS  the selections, space separated
set -euo pipefail
tries=${MAC_TRIES:-3} poll=${MAC_POLL_S:-30}
key="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
gh workflow run mac-builds.yml --ref "${GITHUB_HEAD_REF:-$GITHUB_REF_NAME}" -f sha="$GITHUB_SHA" -f key="$key" -f targets="$MAC_TARGETS"

run=
for _ in {1..20}; do
  run=$(gh run list --workflow mac-builds.yml --event workflow_dispatch --limit 50 --json databaseId,displayTitle \
    --jq ".[] | select(.displayTitle == \"Mac samples $key\") | .databaseId" | head -n 1)
  [ -n "$run" ] && break
  sleep "$poll"
done
[ -n "$run" ] || { echo "::error::The Mac run was asked for but never appeared."; exit 1; }
echo "Mac run: $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$run"

for ((try = 1; ; try++)); do
  while [ "$(gh run view "$run" --json status --jq .status)" != completed ]; do sleep "$poll"; done
  # "<conclusion> <number of steps that ran>": a job no Mac took has no steps.
  read -r conclusion steps < <(gh run view "$run" --json conclusion,jobs --jq '"\(.conclusion) \([.jobs[].steps[]?] | length)"')
  [ "$conclusion" = success ] && exit 0
  if [ "$steps" != 0 ]; then echo "::error::The Mac samples failed ($conclusion)."; exit 1; fi
  if [ "$try" -ge "$tries" ]; then
    echo "::warning::GitHub had no Mac free after $tries tries, so the Mac samples were not built for this commit."
    exit 0
  fi
  echo "No Mac was free (try $try of $tries). Asking again."
  gh run rerun "$run"
  # The old attempt still reads as completed for a moment.
  for _ in {1..10}; do [ "$(gh run view "$run" --json status --jq .status)" != completed ] && break; sleep "$poll"; done
done
