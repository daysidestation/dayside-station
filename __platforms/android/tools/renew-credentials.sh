#!/usr/bin/env bash
# renew-credentials.sh <device>...
# Renews each device's control credentials; one failure does not stop the rest.
# Needs INFISICAL_PROJECT_ID (and DAYSIDE_INFISICAL_DOMAIN when self-hosted).
set -uo pipefail
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || { echo "usage: renew-credentials.sh <device>..." >&2; exit 64; }
pending="${DAYSIDE_PENDING_DIR:-$HOME/.config/dayside/pending}"
failed=()
for device in "$@"; do
  node cli/enroll.mjs "$device" renew "$pending" || failed+=("$device")
done
[ ${#failed[@]} -eq 0 ] && exit 0
message="Not renewed: ${failed[*]}. A kiosk stops answering 30 days after its last renewal."
echo "$message" >&2
command -v osascript >/dev/null && osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "Dayside kiosks"' -e 'end run' "$message"
exit 1
