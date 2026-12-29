# The display contract for Sway. Sourced, never run.
# The window system is chosen before the app's own code runs, so it is a flag.
DISPLAY_FLAGS=(--ozone-platform=wayland)
# Finds the Sway that is running now. Fails when there is none.
display_env() {
  export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=sway
  local socket
  for socket in "$XDG_RUNTIME_DIR"/sway-ipc.*.sock; do
    # A crash leaves its socket behind, so take the one that answers.
    SWAYSOCK=$socket timeout 3 swaymsg -t get_version >/dev/null 2>&1 || continue
    export SWAYSOCK=$socket
    WAYLAND_DISPLAY=$(basename "$(ls -t "$XDG_RUNTIME_DIR"/wayland-? | head -1)")
    export WAYLAND_DISPLAY
    return 0
  done
  return 1
}
display_wait() {
  for _ in $(seq 1 60); do display_env && return; sleep 1; done
  echo "Sway is not answering after 60s"; exit 1
}
display_on() { swaymsg -t get_outputs -r | jq -e --arg o "$1" 'any(.[]; .name == $o and .active)' >/dev/null 2>&1; }
display_prepare() { :; }
# A dark output has no picture to take. Ubuntu builds grim without JPEG.
display_capture() (
  if swaymsg -t get_outputs -r | jq -e --arg o "${KIOSK_OUTPUT:?}" 'any(.[]; .name == $o and .power == false)' >/dev/null 2>&1; then
    echo "The screen is dark now" >&2; exit 1
  fi
  set -o pipefail; grim -o "${KIOSK_OUTPUT:?}" -t ppm - | cjpeg -quality 85 > "$1"
)
# For a terminal with two windows, told apart by their titles.
# Puts a window on an output, full screen. Once, when the window opens.
# A television that is off has no output. Its window then waits as it is: full screen would cover the other window,
# which takes the screen back, and so on.
display_place() { display_on "$2" && swaymsg "[title=\"^$1\$\"] move to output $2, fullscreen enable" >/dev/null; }
display_focus() { swaymsg "[title=\"^$1\$\"] focus" >/dev/null; }
display_power() { swaymsg output "$1" power "$2" >/dev/null; }
