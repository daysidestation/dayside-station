#!/bin/sh
# Runs on the device as root, in this module's folder.
set -eu
unzip -q electron.zip -d electron
rm electron.zip electron/resources/default_app.asar
# The browser sandbox needs this helper where user namespaces are restricted.
chown root:root electron/chrome-sandbox
chmod 4755 electron/chrome-sandbox
