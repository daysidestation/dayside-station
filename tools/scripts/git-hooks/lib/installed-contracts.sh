#!/bin/sh
# The comparison Architecture makes, without its frontend build: a disposable
# installation is captured and every server, CLI and job operation is compared
# with its contract. Browser pages need the real build, so their rows are left to CI.
# Linux only: the installation runs fenced. Exit 0 also means "not checkable here".
#   installed-contracts.sh <base commit>
set -u
base=$1
if [ "$(uname)" != Linux ]; then
  echo "pre-push: the installed contract comparison needs Linux, so CI checks it." >&2
  exit 0
fi
work=$(mktemp -d)
stub=
if [ ! -f frontend/dist/index.html ]; then
  stub=1; mkdir -p frontend/dist
  echo '<!doctype html><html><head></head><body><div id="root"></div></body></html>' > frontend/dist/index.html
fi
trap 'rm -rf "$work"; [ -z "$stub" ] || rm -rf frontend/dist' EXIT
trap 'exit 1' INT TERM

if ! nice -n 19 node scripts/access/rehearse-installed.mjs --capture-only "$work/capture.json" >"$work/log" 2>&1 ||
   ! nice -n 19 node scripts/access/api-inventory.mjs --capture "$work/capture.json" --out "$work/inventory.json" >>"$work/log" 2>&1; then
  echo "The disposable installation could not be captured:" >&2
  tail -n 15 "$work/log" | cut -c1-400 >&2
  exit 1
fi
API_CONTRACT_BASELINE_REF=$base nice -n 19 node scripts/access/check-api-contracts.mjs --mode ci \
  --out "$work/coverage.json" --inventory "$work/inventory.json" >"$work/check" 2>&1
if ! grep -q '"exitCode"' "$work/check"; then
  echo "The contract comparison did not finish:" >&2
  tail -n 5 "$work/check" | cut -c1-400 >&2
  exit 1
fi
# The frontend's rows, pages of other owners ("/admin/x") and "opaque" rows need the real build.
problems=$(grep '^error ' "$work/check" | grep -vE '^error [^ ]+ (frontend |[^ ]+ /|\(unknown\) +installed surface)' || true)
[ -z "$problems" ] && exit 0
printf '%s\n' "$problems" | cut -c1-300 | head -n 20 >&2
exit 1
