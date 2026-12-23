#!/usr/bin/env bash
# Every hub test. Needs Linux: flock, bash 4 and mpv.
cd "$(dirname "$0")/.." || exit 1
export PYTHONDONTWRITEBYTECODE=1
one() {
  local dir="${1%/*}" out rc
  case "$1" in *.py) set -- "$1" python3;; *.lua) set -- "$1" lua5.4;; *) set -- "$1" bash;; esac
  out=$(cd "$dir" && timeout 300 "$2" "${1##*/}" 2>&1 </dev/null); rc=$?
  if (( rc == 0 )); then echo "ok   $1"; else printf 'FAIL %s (%s)\n%s\n' "$1" "$rc" "$(tail -40 <<< "$out")"; fi
  return $rc
}
export -f one
printf '%s\n' ./test_* tests/test_*.sh tests/test_*.py | xargs -P 4 -I{} bash -c 'one "$1"' _ {}
