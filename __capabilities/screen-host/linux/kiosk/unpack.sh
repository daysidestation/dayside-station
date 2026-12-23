#!/bin/sh
# Runs on the device as root, in this module's folder.
set -eu
unzip -q electron.zip -d electron
rm electron.zip electron/resources/default_app.asar
# Without its default app, Electron runs only what is in this folder.
mv terminal electron/resources/app
# The browser sandbox needs this helper where user namespaces are restricted.
chown root:root electron/chrome-sandbox
chmod 4755 electron/chrome-sandbox

# The desktop icon may start this one service again without a password.
. /etc/dayside/device.env
install -d /etc/polkit-1/rules.d
cat > /etc/polkit-1/rules.d/50-dayside-kiosk.rules <<RULE
polkit.addRule(function (action, subject) {
  if (action.id == "org.freedesktop.systemd1.manage-units" && subject.user == "$DEVICE_USER"
      && action.lookup("unit") == "dayside-kiosk.service"
      && ["start", "restart"].indexOf(action.lookup("verb")) >= 0) return polkit.Result.YES;
});
RULE
