#!/bin/sh

# Configure DaysideStation environment
# PWD is set by Dockerfile WORKDIR directive (/usr/src/app)
export DAYSIDE_BASE_PATH="${PWD}"
export DAYSIDE_ENV="docker"

# Set the time zone from system.yml unless TZ is already set in the environment
SYSTEM_YML="/usr/src/app/data/system/config/system.yml"
if [ -n "$TZ" ]; then
    echo "Timezone configured from the environment: $TZ"
elif [ -f "$SYSTEM_YML" ]; then
    FILE_TZ=$(yq '.timezone' "$SYSTEM_YML")
    if [ ! -z "$FILE_TZ" ] && [ "$FILE_TZ" != "null" ]; then
        export TZ="$FILE_TZ"
        echo "Timezone configured from system.yml: $TZ"
    fi
fi

cd /usr/src/app/
# host_private_key is only present when an SSH key is mounted in.
[ -f host_private_key ] && chown node:node host_private_key && chmod 400 host_private_key
chown node:node known_hosts

# Provision ADB keys from persistent data volume (survives container rebuilds).
# ADB server runs as root, so keys go to /root/.android/.
# Also provision for the node user in case ADB is invoked from the app process.
ADB_KEY_SRC="/usr/src/app/data/system/config/adb"
if [ -f "$ADB_KEY_SRC/adbkey" ]; then
    for ADB_KEY_DST in /root/.android /home/node/.android; do
        mkdir -p "$ADB_KEY_DST"
        cp "$ADB_KEY_SRC/adbkey" "$ADB_KEY_DST/adbkey"
        cp "$ADB_KEY_SRC/adbkey.pub" "$ADB_KEY_DST/adbkey.pub"
        chmod 600 "$ADB_KEY_DST/adbkey"
    done
    chown -R node:node /home/node/.android
    echo "ADB keys provisioned from data/system/config/adb"
fi

# Provision Android app payload jars from the persistent data volume. The
# hosted path /payloads/* is served from frontend/dist, which is baked into the
# image — every rebuild WIPES it (bit us twice on 2026-08-23, mid-deploy). The
# durable copies live in data/system/payloads/; restore them on every start so
# the tablet's payload URLs never dangle after a redeploy.
PAYLOAD_SRC="/usr/src/app/data/system/payloads"
if [ -d "$PAYLOAD_SRC" ]; then
    mkdir -p /usr/src/app/frontend/dist/payloads
    cp "$PAYLOAD_SRC"/*.jar /usr/src/app/frontend/dist/payloads/ 2>/dev/null || true
    echo "[Entrypoint] Android payloads restored: $(ls /usr/src/app/frontend/dist/payloads 2>/dev/null | wc -l) jar(s)"
fi

# Fix data volume ownership (handles Dropbox drift, manual edits)
if [ -d "/usr/src/app/data" ]; then
    BAD_FILES=$(find /usr/src/app/data -not -user node 2>/dev/null | head -1)
    if [ -n "$BAD_FILES" ]; then
        echo "[Entrypoint] Fixing data directory ownership..."
        find /usr/src/app/data -not -user node -exec chown node:node {} +
        echo "[Entrypoint] Ownership fix complete"
    else
        echo "[Entrypoint] Data directory ownership OK"
    fi
fi

# Fix media volume ownership. Keep first-use repairs synchronous when the app
# cannot access the mount. A healthy library can take minutes to walk, so wait
# for the same local endpoint as the health check before scanning its children.
repair_media() {
    nice -n 19 find /usr/src/app/media ! -user node -exec chown -h node:node {} + ||
        echo "[Entrypoint] Media ownership check failed" >&2
}

if [ -d /usr/src/app/media ]; then
    if su-exec node sh -c 'test -r /usr/src/app/media && test -x /usr/src/app/media && test -w /usr/src/app/media'; then
        (
            attempts=0
            until curl --noproxy '*' -fsS --max-time 2 http://localhost:3111/ >/dev/null 2>&1; do
                attempts=$((attempts + 1))
                [ "$attempts" -ge 60 ] && break
                sleep 3
            done
            repair_media
        ) &
    else
        repair_media
    fi
fi

# The app's own copy of the certificate for its second HTTPS port. The key stays
# readable by root alone where it is mounted, and the app does not run as root.
# Copied again every 30 minutes, because the certificate is renewed.
# __docs/reference/core/finding-the-station.md
if [ -n "$DAYSIDE_TLS_DIR" ]; then
    . /usr/src/app/copy-certificate.sh
    CERTIFICATE_FROM="$DAYSIDE_TLS_DIR"
    export DAYSIDE_TLS_DIR=/run/dayside-tls
    if copy_certificate "$CERTIFICATE_FROM" "$DAYSIDE_TLS_DIR" node; then
        echo "[Entrypoint] Certificate ready for the second HTTPS port"
    else
        echo "[Entrypoint] Certificate not copied; the second HTTPS port stays shut"
    fi
    ( while sleep 1800; do copy_certificate "$CERTIFICATE_FROM" "$DAYSIDE_TLS_DIR" node; done ) &
fi

# Drop privileges and start app
cd __backend
exec su-exec node sh /usr/src/app/supervise.sh node index.js
