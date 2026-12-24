#!/bin/bash
# Start the terminal once the display, network and sound are ready.
# Settings come from /etc/dayside/kiosk.env.
set -u
: "${KIOSK_URL:?}"

for _ in $(seq 1 100); do xset -q >/dev/null 2>&1 && break; sleep 0.1; done
xset -q >/dev/null 2>&1 || echo "display is not answering after 10s; continuing"
xrandr --output "${KIOSK_OUTPUT:-HDMI-1}" --mode "${KIOSK_MODE:-1920x1080}"

# Only the network, never a name: the terminal finds the station with no DNS, and keeps trying.
network() { ip -4 route show default 2>/dev/null | grep -q .; }
for _ in $(seq 1 60); do network && break; sleep 1; done
network || echo "no network after 60s; starting anyway"

# With no sound output at launch, a browser's audio fails and games freeze on a
# white screen. Restart sound once if needed, then start anyway after 20s.
sound() { pactl list short sinks 2>/dev/null | grep -q .; }
sound || systemctl --user restart pipewire pipewire-pulse wireplumber 2>/dev/null || true
for _ in $(seq 1 20); do sound && break; sleep 1; done
sound || echo "no sound output after 20s; starting anyway"

# The launcher: in the menu, for the taskbar, and on the desktop.
HERE=$(dirname "$0")
ENTRY=dayside-terminal.desktop
DESKTOP=$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")
install -D -m 0644 "$HERE/dayside-terminal.svg" "$HOME/.local/share/icons/hicolor/scalable/apps/dayside-terminal.svg"
install -D -m 0755 "$HERE/$ENTRY" "$HOME/.local/share/applications/$ENTRY"
if [ -d "$DESKTOP" ] && install -m 0755 "$HERE/$ENTRY" "$DESKTOP/$ENTRY"; then
  # Xfce asks before opening an icon that is not marked with its own checksum.
  gio set -t string "$DESKTOP/$ENTRY" metadata::xfce-exe-checksum "$(sha256sum "$DESKTOP/$ENTRY" | cut -d' ' -f1)" 2>/dev/null || true
fi

unset ELECTRON_RUN_AS_NODE NODE_OPTIONS
exec "$HERE/electron/electron"
