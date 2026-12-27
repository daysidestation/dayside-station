# Finding the station

A device reaches the station by one name, over HTTPS, wherever it is. At home it goes straight to the server, with no DNS
and no internet needed. Away from home it uses DNS like any other site. Every port and
route is listed in [Names, addresses and ports](network-map.md).

## The order

| Step | Tried | Helps when |
|---|---|---|
| 1 | The home address that worked last, and the one set at install | Normal starts, and starts with no internet |
| 2 | The server's announcement on the home network | The server has a new address, or uses another port |
| 3 | DNS, home addresses first | Away from home, or on another network |
| 4 | Every address on the device's own home network, at most 254 | Announcements do not get through |

The first place where the station answers is used. It is checked again after a minute, or at once when a connection fails.
If only an address outside the home works, it is used without waiting, and the way home is looked for every ten minutes.
Only home addresses are remembered. If nothing is found, the device keeps trying, with a full search at most once a minute.

A phone or tablet that leaves home sets `station.roams: true` as well, which changes the order:

- Step 4 never runs, so a stranger's network is not searched. On mobile data only DNS is asked.
- DNS is asked at the same time as the saved address, before the announcement, so another network costs little waiting.
- A way that works from outside is kept while it works. On Wi-Fi the way home is still looked for every ten minutes.
- An address outside must serve. One that holds the certificate and turns the phone away is not used, and the app's
  requests and page never go straight to it: a request waits for the way home, or fails as with no connection.
  Android tries a direct connection by itself after a failed proxy; `CarriedOnly` refuses it.
- With a VPN up, the home address gets up to six seconds more when the first try fails, because a VPN has to wake. While
  an outside address is in use, home is tried again every ten seconds beside it.
- What a search finds counts only on the network it began on; after a change it looks again, three times at most. An
  outside address never replaces the home address found while it was looked for.
- If nothing answers, requests fail at once for ten seconds, or until the network changes.

## What counts as the station

Anything on the network can claim to be the station, so an address is only a hint until it passes both checks:

1. It holds a valid certificate for the station's name. Otherwise it is refused.
2. `GET /api/v1/health/live` answers 200. A place with the right certificate and no such answer, as during a restart, is
   used only when no better one is found.

On Android the health answer must be the station's own JSON, and only a 5xx or a connection cut off counts as a restart. A
sign-in page, a redirect, a 401 or a 403 comes from something in front of the station, so that address is refused.

The browser or program then makes its own HTTPS connection and checks the certificate again. The page sees the same name
whichever address and port were used, so its sign-in and saved settings stay.

## The announcement

The server announces the service `_dayside._tcp` with mDNS (DNS-SD, also called Bonjour): its address, port 443 for the
reverse proxy and port 3443 for the second door. mDNS stays inside one network. It does not cross routers or a VPN, and
some guest Wi-Fi networks block it.

On a Linux server that runs `avahi-daemon`, copy both files in
[tools/docker/avahi](../../../tools/docker/avahi/dayside.service) to `/etc/avahi/services`; without a second door, only
`dayside.service`. Avahi reads them at once. Check from another computer:

```sh
dns-sd -B _dayside._tcp local      # macOS
avahi-browse -rt _dayside._tcp     # Linux
```

The host announces it, because multicast does not leave a container's own network.

## The second door

Normally a reverse proxy holds the certificate, and the server behind it speaks plain HTTP. If the proxy stops, plain HTTP
cannot take over: screens could not sign in, and browsers would refuse the microphone and MIDI. So the server can also
serve HTTPS itself ([secondDoor.mjs](../../../__backend/src/0_system/http/secondDoor.mjs)).

| Setting | Meaning |
|---|---|
| `DAYSIDE_TLS_DIR` | Folder with `fullchain.pem` and `privkey.pem`. The door stays shut when it is not set |
| `DAYSIDE_TLS_PORT` | Its port, `3443` by default |

- Use the certificate the proxy uses. Mount it read-only, publish the port to the home network, and do not forward the
  port on the router. With certbot, `live/<name>` holds links into `archive/<name>`, so mount both under one parent.
- The key can stay readable by root alone. At start, and every 30 minutes, the container copies both files to a folder
  only the app can read. The app reads that copy again every hour, so a renewal needs no restart.
- It serves the same requests under the same access rules. Forwarding headers are dropped, since no proxy is in front.
- It opens only in the container of a real installation: not in development, the demo or a test harness.
- If it cannot open, the server starts as usual and logs `server.second_door.not_opened` or `server.second_door.failed`.

It covers a stopped proxy. Nothing covers a stopped server.

## Each kind of device

| Device | How |
|---|---|
| Linux screen | Built into [the terminal](../../../__platforms/linux/terminal/README.md). The browser reaches the station through a small carrier on the same machine, which connects to the station only and cannot read what it carries |
| Linux background program | Node loads [lookup.mjs](../../../__platforms/linux/terminal/lookup.mjs) first; the program needs no change. The sensor bridge uses it |
| Android app | Built in, on where the device file sets `station.find: true` ([StationRoute](../../../__platforms/android/core/src/main/java/dev/daysidestation/dayside/core/station/StationRoute.java)). The page and the app's own HTTPS requests take a carrier inside the app. The phone's push link uses the address that was found, on the usual port, and DNS when there is none |
| ESP32 boards | Not built. They use the address set when they were flashed |
| Other computers | Ordinary DNS or a [`hosts` entry](network-map.md#a-computer-without-our-software) |

The Android app logs `station is at <address>:<port>` too, and `station not found` once each time it loses the station.
Both are in its own `GET /log`. A device with `heartbeat.logStoreUrl` also sends them to the log store as `station.route`.
An address set at install exists on Linux only.

The Linux rules are in [address.mjs](../../../__platforms/linux/terminal/address.mjs) and the mDNS question in
[announced.mjs](../../../__platforms/linux/terminal/announced.mjs); the Android ones are in `StationFinder` and
`StationAnnounced`, next to `StationRoute`. Change them together.

## Changing a screen's address

A browser keeps saved settings and game progress apart by address. When a Linux screen moves to another name, set
`KIOSK_PREVIOUS_URL` to its old start page: the terminal copies what was saved there once, before it opens. The old copy
stays, so going back is safe. A browser's pairing belongs to one address, so pair the screen again after the move.

On an Android kiosk, set `webview.startUrl` to the new page and `webview.previousUrl` to the old one in the device file,
raise the version, build and install. The app copies what was saved before the first page opens, and keeps its pairing.
Pages the server still asks for at the old address open at the new one, so screens can move one at a time. When all have
moved, set `daysideHost` in `hardware/devices.yml` and restart the server.

Only `localStorage` is copied. Unsent recordings and unsent game progress are in the browser's databases, so move a
screen when nothing is waiting to be sent.

## When a screen cannot find the station

1. Its log names each new place: `station is at <address>:<port>`. With no such line, nothing passed the checks.
2. Check the announcement with the commands above.
3. Check the certificate at an address: `curl --resolve <name>:443:<address> https://<name>/api/v1/health/live`. Use port
   3443 in both places for the second door.
4. An expired certificate stops every route, since nothing can prove it is the station.
