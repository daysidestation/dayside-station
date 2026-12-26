#!/bin/bash
# Start the terminal once the display, network and sound are ready.
# Settings come from /etc/dayside/kiosk.env.
set -u
: "${KIOSK_URL:?}"

HERE=$(dirname "$0")
. "$HERE/../display/display.sh"
display_env
display_wait
display_prepare

# Only the network, never a name: the terminal finds the station with no DNS, and keeps trying.
network() { ip -4 route show default 2>/dev/null | grep -q .; }
for _ in $(seq 1 60); do network && break; sleep 1; done
network || echo "no network after 60s; starting anyway"

# With no sound output at launch, a browser's audio fails and games freeze on a
# white screen. Restart sound once if needed, then start anyway after 20s.
sound() { pw-dump 2>/dev/null | grep -q '"Audio/Sink"'; }
sound || systemctl --user restart pipewire pipewire-pulse wireplumber 2>/dev/null || true
for _ in $(seq 1 20); do sound && break; sleep 1; done
sound || echo "no sound output after 20s; starting anyway"

# The launcher: in the menu, for the taskbar, and on the desktop.
ENTRY=dayside-terminal.desktop
DESKTOP=$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")
install -D -m 0644 "$HERE/dayside-terminal.svg" "$HOME/.local/share/icons/hicolor/scalable/apps/dayside-terminal.svg"
install -D -m 0755 "$HERE/$ENTRY" "$HOME/.local/share/applications/$ENTRY"
if [ -d "$DESKTOP" ] && install -m 0755 "$HERE/$ENTRY" "$DESKTOP/$ENTRY"; then
  # Xfce asks before opening an icon that is not marked with its own checksum.
  gio set -t string "$DESKTOP/$ENTRY" metadata::xfce-exe-checksum "$(sha256sum "$DESKTOP/$ENTRY" | cut -d' ' -f1)" 2>/dev/null || true
fi

# Only a build with that part has a second window, whatever settings are left from before.
[ -f "$HERE/../second-output/wake.sh" ] || unset KIOSK_SECOND_URL

unset ELECTRON_RUN_AS_NODE NODE_OPTIONS
exec "$HERE/electron/electron" "${DISPLAY_FLAGS[@]}"
