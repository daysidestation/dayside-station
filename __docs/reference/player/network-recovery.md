# Independent network recovery

`network_guard.py` runs as a root system service, independently of the playback
process and its user services. Python's standard library, NetworkManager,
`iproute2`, and `ping` are required. It checks every 30 seconds after the prior
check finishes, beginning 45 seconds after boot.

A healthy check requires a global IPv4 address on the configured Wi-Fi interface,
a usable local IPv4 route, and a successful interface-bound IPv4 ping to either
the configured LAN probe or the interface's default gateway. The gateway is tried
when the LAN probe is unreachable. IPv6 connectivity alone does not count. Choose a
reliable, always-on LAN server or gateway that permits ICMP echo. Internet access,
DNS, and the playback application are not dependencies. A LAN server under maintenance does not trigger recovery if the default gateway
still responds. If both targets reject ICMP echo, recovery will trigger even
though some other traffic might work.

After three consecutive unhealthy checks, the guard disconnects Wi-Fi and brings
up the configured NetworkManager connection by UUID. Three failed reconnects
cause the next attempt to restart NetworkManager before reconnecting. Recovery
attempts are at least 180 seconds apart. A successful health check clears the
failure and reconnect counts; the most recent recovery time remains as a cooldown
if connectivity immediately fails again. This handles future DHCP lease loss and
recoverable NetworkManager/Wi-Fi failures without rebooting the host. It cannot
repair failed access points, power loss, hardware faults, or an unavailable LAN.

Every command has a timeout; even the escalation path has an 81-second maximum
command budget. The service has a 90-second timeout and kills its entire process
group. A file lock prevents concurrent recovery. Counters and cooldown persist in
`/var/lib/playback-hub-network-guard/state.json`, written atomically before any
network mutation. Missing or invalid configuration stops recovery and emits a journal event.
Corrupt state is quarantined and counters reset with a fresh cooldown; recovery
resumes after 180 seconds if connectivity is still unhealthy. Unchanged healthy
checks do not rewrite state or change networking.

## Install

It ships in the [playback hub package](../../../__capabilities/playback/services/playback-hub/README.md#deployment)
as `dayside-playback-hub-network.timer`. Set these in `/etc/dayside/playback-hub.env`
on the hub, and keep the values out of the repository:

```sh
HUB_WIFI_INTERFACE=<wifi-interface>
HUB_CONNECTION_UUID=<NetworkManager-connection-uuid>
HUB_LAN_PROBE=<reliable-LAN-IPv4-address>
```

Find the interface with `nmcli device status` and connection UUID with
`nmcli -f NAME,UUID,DEVICE connection show`. Check them as root without touching the network:

```sh
sh -c 'set -a; . /etc/dayside/playback-hub.env; exec python3 /opt/dayside/current/playback-hub/network_guard.py --check-only'
journalctl -u dayside-playback-hub-network.service -n 30 --no-pager
```

Check mode returns 0 for healthy, 1 for unhealthy, and 2 for configuration or
execution errors. The regular service also returns 1 while connectivity is
unhealthy; the timer continues scheduling after failures. Structured JSON events
use the `hub.network.*` prefix. To disable recovery, run
`sudo systemctl disable --now dayside-playback-hub-network.timer`. Stopping the timer
does not interrupt an already running recovery; stop its service as well if
needed. NetworkManager restarts briefly affect all host interfaces.

`--state-dir` overrides the state location for isolated validation. Run unit tests
with `python3 -m unittest discover -s . -p 'test_network_guard.py'` from the hub's source directory.
