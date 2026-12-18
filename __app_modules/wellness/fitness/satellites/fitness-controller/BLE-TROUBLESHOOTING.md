# BLE Troubleshooting Guide

## BlueZ Stale GATT Cache (Critical)

**Symptom:** `BleakClient` connects but GATT service discovery hangs (TimeoutError), or `[org.bluez.Error.NotPermitted] Notify acquired`.

**Root cause:** BlueZ caches GATT service data for previously-connected devices. On reconnect, it tries to use the cached services, but the device rejects the stale data and GATT discovery hangs indefinitely.

**Fix:** Clear the device from BlueZ cache before each connection attempt:
```python
subprocess.run(["bluetoothctl", "remove", address], capture_output=True, timeout=5)
```

This is implemented in both `generateMonitorScript()` (jumprope) and `_generateHRScanScript()` (HR devices) via the `clear_bluez_cache()` helper.

**Manual fix:**
```bash
bluetoothctl remove <MAC_ADDRESS>
```

## BLE Adapter Gets Stuck

**Symptom:** Kernel log shows `ACL packet for unknown connection handle`. All BLE connections fail.

**Cause:** Rapid connect/disconnect cycles (e.g., aggressive scan loops) leave orphaned connection handles in the kernel BLE stack.

**Fix:** USB power-cycle the Bluetooth adapter:
```bash
# Find the USB port
lsusb | grep -i bluetooth
# Unbind and rebind (adjust port as needed)
echo "3-3" | sudo tee /sys/bus/usb/drivers/usb/unbind
sleep 3
echo "3-3" | sudo tee /sys/bus/usb/drivers/usb/bind
sleep 3
sudo systemctl restart bluetooth
```

## A Monitor Hangs Silently (2026-12-18)

**Symptom:** a device's `docker logs` lines stop for good (for the ball, the last line was `[ball punching_ball] not found; next look in 3s` at boot), the device is awake and advertising, and the app never sees it. The monitor's `python3` process is alive, sleeping in `ep_poll`, with no D-Bus traffic (`strace -p <pid>` shows nothing).

**Cause:** a BlueZ D-Bus reply that never came. The monitor awaited it with no timeout, and nothing watched the monitor.

**Now handled by the bridge:** every BlueZ await in the generated monitor has a hard timeout (scan 20 s, connect 30 s, notify 10 s, disconnect 5 s); a connected idle link prints `{"status": "alive"}` every 10 s; `BLEManager` kills (`SIGKILL`) a monitor silent for 45 s and starts a fresh one 2 s later (`fitness.ble.monitor_stalled`, `fitness.ble.monitor_restarted` in the log store), and restarts any monitor that exits on its own. Only `stopMonitoring`/`cleanup` end one for good. The ball scans continuously (0.5-1 s between scans, each returning the moment it advertises).

**Same day, second failure mode:** a monitor's BlueZ client wedged so that every scan failed with `[org.bluez.Error.InProgress] Operation already in progress`, while a fresh process found the ball at once. The monitor kept printing, so the silence watchdog never fired, and repeated misses were not logged. Now each new kind of scan error gets a stdout line and a `fitness.punching_ball.scan_error` event, and after `MAX_CONSECUTIVE_ERRORS = 5` the monitor prints `{"status": "fatal"}` (`fitness.ble.monitor_wedged`) and exits 3, so the bridge restarts it on a fresh D-Bus connection.

**Root cause and fix:** BlueZ answers `InProgress` when a client that already has a start/stop-discovery request pending asks again, and that pending state lives with the client's D-Bus connection. The monitor started and stopped discovery on every look (every second, after the first fix), racing the jump rope and HR scanners on the same adapter. The monitor now holds **one discovery session open** (`TargetScanner`) until the target advertises, stops it only to connect, and starts it again after the link ends. `test/bleMonitorSupervision.test.mjs` runs the generated script against a fake bleak (`test/fixtures/fake_bleak`) and counts: one start, no stops, while the target is away.

## Multiple BleakScanner Processes

**Symptom:** `find_device_by_address` returns nothing even though `bluetoothctl scan on` sees the device.

**Cause:** Multiple Python processes running `BleakScanner` compete for the BlueZ D-Bus adapter. One scanner blocks the other.

**Fix:** Use `BleakScanner.discover()` instead of `find_device_by_address()`, and match by address in the results. The HR scan also uses a 30-second scan interval (not 10s) to reduce contention.

## Apple Watch / HeartCast HR

HeartCast broadcasts standard BLE HR service (`0x180D`) from the iPhone as a bridge for the Apple Watch. Requirements:

1. HeartCast app on iPhone AND Apple Watch
2. **Start a session on the Watch** — without this, HeartCast shows 0 bpm
3. iPhone acts as BLE bridge; Apple Watch does not broadcast HR directly
4. iPhone rotates its BLE MAC address — the HR scan handles this by spawning new monitor tasks for new addresses

## Renpho R-Q008 Jumprope

- BLE address: household config, never code. The controller monitors every fitness-config `equipment` entry that has a `ble:` address and a `type` with a decoder (`jumprope`), read from `GET /api/v1/fitness` at startup. The GATT characteristic is the decoder's (`ble_characteristic:` on the entry overrides it). With no such entry, or the app unreachable at boot, it falls back to an optional host-local `config/ble-devices.json` (`{ <key>: { name, address, type, characteristic? } }`) mounted read-only into the container.
- Custom characteristic UUID: `00005303-0000-0041-4c50-574953450000` (`RenphoJumpropeDecoder.CHARACTERISTIC`)
- Only advertises when powered on (bluetooth icon flashing on LCD)
- GATT services only discoverable on first connection after power-on if BlueZ cache is stale (see cache fix above)
- Data comes as two alternating packet types (0xAD = jump data, 0xAF = status)

## Docker Container BLE Access

The container uses the host's BlueZ daemon via D-Bus mounts:
- `/run/dbus:/run/dbus:rw`
- `/var/run/dbus:/var/run/dbus:rw`

Required Docker capabilities: `NET_ADMIN`, `NET_RAW`, `SYS_ADMIN`

The container's `bluetoothctl` is a client — the actual `bluetoothd` runs on the host. BlueZ version mismatch between container and host is generally not an issue.

## Verifying BLE Hardware

```bash
# Check adapter
hciconfig hci0

# Scan for devices (from host)
timeout 10 bluetoothctl scan on

# Check RSSI for a specific device
bluetoothctl info <MAC_ADDRESS> | grep RSSI

# Check kernel errors
dmesg | grep -i bluetooth | tail -20
```

## The Ball (or Any App-Configured Device) Is Never Watched After a Restart (2026-12-18)

**Symptom:** the bridge log has no `[ball ...]` lines at all; startup says
`Could not fetch fitness config ... Unexpected token <` and then
`BLE devices configured from local-file: RENPHO_JUMPROPE`.

**Cause:** the bridge exits after 120 s without its websocket (by design) and
restarts. If the app server is still down (a 502 page), the device list could
not be read, the bridge started on the local file only, and it never asked
again. The punching ball went unwatched for 10 hours.

**Now:** `fitnessConfigLoader.mjs` treats any non-JSON or non-2xx answer as a
failure and keeps asking (5, 10, 20, 40, then every 60 s). When the config
arrives, `BLEManager.adoptAppEquipment` starts the app's devices, keeps a
monitor already on the same address, and stops one the app no longer lists.
The log says `BLE devices from app-config adopted after a late start`.

**By hand:** `docker restart daylight-fitness` on the garage box.
