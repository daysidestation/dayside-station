# The display contract for X11. Sourced, never run.
DISPLAY_FLAGS=()
display_env() { export DISPLAY=:0 XAUTHORITY="$HOME/.Xauthority"; }
display_wait() {
  for _ in $(seq 1 100); do xset -q >/dev/null 2>&1 && return; sleep 0.1; done
  echo "display is not answering after 10s; continuing"
}
display_prepare() { no_gestures; xrandr --output "${KIOSK_OUTPUT:-HDMI-1}" --mode "${KIOSK_MODE:-1920x1080}"; }
# Linux Mint's Touchegg turns several fingers on the screen into "show desktop", "close window" and the start menu.
# This entry keeps it from starting when the account signs in.
no_gestures() {
  mkdir -p "$HOME/.config/autostart"
  printf '[Desktop Entry]\nType=Application\nName=Touchegg\nExec=touchegg\nHidden=true\n' > "$HOME/.config/autostart/touchegg.desktop"
  pkill -u "$(id -u)" -x touchegg || true
}
display_capture() { scrot --overwrite --quality 85 "$1"; }
