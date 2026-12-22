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

**Same day, second failure mode:** a monitor's BlueZ client wedged so that every scan failed with `[org.bluez.Error.InProgress] Operation already in progress`, while a fresh process found the ball at once. The monitor kept printing, so the silence watchdog never fired, and repeated misses were not logged. After five consecutive failures the monitor emits a fatal line (`fitness.ble.monitor_wedged`) and exits 3. The supervisor restarts only that monitor on a fresh D-Bus connection.

### Distinguishing discovery from a failing GATT link

Check `phase` and `consecutive` on error and fatal lines. A successful discovery clears the `scan` streak. A missing advertisement produces `waiting` and leaves discovery running. Failures during `connect` and `notify` share a separate streak that survives rediscovery. A disconnect before the first nonempty notification or ten seconds of stable listening counts as a notify failure. Either sign of link health clears the streak, so an idle ball needs no punches. Each streak doubles its own retry delay up to the decoder's configured limit.

Under `fitness.punching_ball`, the first failure emits `scan_error` (historical name, check the phase) and `reconnect_scheduled`. During a continuing incident, `retry_summary` reports at most once per minute per device. Its count includes all failures since the previous summary, including fatal attempts. Its phase is the most recent failure. The `recovered` count covers the entire incident across process restarts. Fatal events remain individually visible.

### Why the ball's link ended

Every link attempt leaves one record in the `attempts` list of `fitness.punching_ball.punch.aggregated` (and one `link attempt:` line in `docker logs`): `rssi` when the ball was found, `setupMs` to connect (null if it never did), `upMs` the link held, `punches` heard on it, `end` (`disconnected`, `connect`, `notify`, `monitor_exit`) and `code`, the adapter's own disconnect reason:

| `code` | Meaning | Points to |
|---|---|---|
| 8 (0x08) | Connection timeout: nothing heard from the ball in time | Radio: interference, distance, a body in the way, a busy adapter |
| 19 (0x13) | The ball ended the link | The ball: it went to sleep or restarted |
| 22 (0x16) | This host ended the link | The bridge or BlueZ |
| 62 (0x3e) | The link was never established | Radio, at connect time |
| null | Not heard, or two devices dropped at once | |

The codes come from `src/hci_disconnects.py`, a listen-only HCI socket. Without the privilege for it, links are logged with `code: null` and nothing else changes.

The ball counts hits while nobody is listening. Its decoder therefore survives a supervised monitor restart, so hits made meanwhile are still counted from its next frame.

2026-12-17 to 12-21: 3,027 hits heard. None were lost on an open link. With a workout running 72% were missed and links held about 3 s; without one, 15% and 16 s.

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

## What the Bridge Reports About Each Device

Every 5 s (`bleStatusBroadcast.mjs`) the bridge sends one `ble_device_status`
message on the `fitness` topic: `at`, `bootId`, `configSource` (`app-config`,
`local-file` or `none`), `configPending` (true while `fitnessConfigLoader` is
still asking the app for the device list), and `devices[]`, one entry per
configured device from `BLEManager.getDeviceStatuses()`:
`{ equipmentId, type, state, restarts, silentMs }`.

| State | Means |
|-------|-------|
| `connected` | The monitor is running and its last status was `connected` or `listening`, or it sent data. |
| `scanning` | The monitor is running and looking for the device (any other status line). A sleeping ball reads this. |
| `stuck` | The monitor is running but has printed nothing for 35 s (`MONITOR_STUCK_MS`). |
| `restarting` | The watchdog killed the monitor (no output for 45 s), or it exited and a fresh one starts 2 s later. |
| `not-watched` | No monitor for the device: never started, stopped, or a restart failed (the bridge then drops its state). |

The stuck threshold sits above 30 s on purpose: after `connecting` the monitor
can print nothing for up to its 30 s connect timeout, and that is a slow
connect. The `{"status": "alive"}` heartbeat (every 10 s on an idle link)
keeps a connected monitor from reading stuck.

The frame carries `source: 'fitness'` so the app relays it to the kiosk and the
server's `BleDeviceWatch` sees it, but it is sent by `createBleStatusSender`
and stays out of `broadcastFitnessData`. It is a report about the sensors, not
a sample: going through `broadcastFitnessData` would advance `sourceSeq` and
the data-path health the kiosk uses to judge a stalled sensor feed, so a bridge
with no sensor data would still look alive. It is dropped while the websocket
is down.

What the Reflex Ball screen and the server do with it (the Ready screen's
messages, `fitness.ble.device_unwatched`, `fitness.ble.bridge_silent`) is in
`__docs/reference/fitness/reflex-ball.md`, "When the ball doesn't show up".
