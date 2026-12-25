# Names, addresses and ports

How a request reaches the station, from home and from outside, and which port each part listens on. Who may do what once
it arrives is in [Network exposure](network-exposure.md). How a device finds the server with no DNS is in
[Finding the station](finding-the-station.md).

This repository is public, so real names and addresses do not go here. Keep them in your own private notes, under the
placeholders used below.

| Placeholder | Meaning |
|---|---|
| `{station-name}` | The one name people and devices use, such as `station.example.com` |
| `{server-ip}` | The server's address at home. Reserve it on the router |
| `{home-ip}` | The home's public address |

## The rules

1. **One name.** Every page is `https://{station-name}/<path>`, at home and away. A second name for home use splits
   sign-ins, pairings and saved settings, because a browser keeps those per name.
2. **At home, traffic stays at home.** A device on the home network connects to `{server-ip}`, not to Cloudflare.
3. **No internet needed at home.** With the router on and the internet down, screens still open and work.
4. **From outside, the VPN or an approved address.** Anything else is refused before it reaches the station.

## The way in

| From | Name lookup | Path |
|---|---|---|
| Our Linux screen, or an Android app with `station.find` | None needed: the device finds the server itself | Device → `{server-ip}:443` → reverse proxy → station |
| The same, when the proxy is down | The same | Device → `{server-ip}:3443` → station |
| A computer with a `hosts` line | Its own `hosts` file | Computer → `{server-ip}:443` → reverse proxy → station |
| A computer at home without one | Public DNS, which gives Cloudflare's address | Out through Cloudflare and back. It works, but breaks rules 2 and 3 |
| Away, on an approved address | Public DNS | Cloudflare → `{home-ip}:443` → reverse proxy → station |
| Away, on the VPN | Whatever DNS the VPN profile sets | Straight to `{server-ip}` when that DNS gives the home address, otherwise through Cloudflare |
| Webhooks | Public DNS | Cloudflare, only for their own path and source addresses |
| ESP32 boards | None: the address is set when they are flashed | Board → the host and port in its config |
| Containers beside the station | Docker's own names | Container → `dayside-station:3111` |

The public DNS record for `{station-name}` is proxied, so it never shows `{home-ip}` or `{server-ip}`. Do not add a second
record that points at `{server-ip}`: it is a second name, and it needs the internet to resolve.

### Why not DNS at home

A home DNS server such as Pi-hole can answer `{station-name}` with `{server-ip}`, but only for devices that ask it. Some
provider gateways cannot hand out another DNS server, and bridge mode can take down whatever else depends on the gateway,
such as MoCA or a phone line. So finding the server belongs to each device.

### A computer without our software

Add one line to its `hosts` file (`/etc/hosts`; on Windows, `C:\Windows\System32\drivers\etc\hosts`):

```
{server-ip}  {station-name}
```

Use it only on computers that stay at home, since a laptop that leaves would look for the server at that address
everywhere. If the server's address changes, change the line. Check which way a request goes:

```sh
curl -s -o /dev/null -w '%{remote_ip}\n' https://{station-name}/build.txt    # want {server-ip}
```

## Ports on the server

| Port | What | Reachable from |
|---|---|---|
| 443 TCP | Reverse proxy. HTTPS for every name; holds the certificate | Home, and the internet through the router |
| 80 TCP | Reverse proxy. Plain HTTP | Home |
| 3443 TCP | The station's own HTTPS, the [second door](finding-the-station.md#the-second-door) | Home only. Do not forward it |
| 3111 TCP | The station: pages, API and `/ws`, plain HTTP | Home only. The proxy, containers and boards use it. Browsers should not: the microphone, MIDI and sign-in need HTTPS |
| 5353 UDP | mDNS, which announces the station | Home only |
| 51820 UDP | WireGuard | The internet, forwarded by the router |
| 9428 TCP | Log store. It has no sign-in of its own | Home only |
| 5514 UDP | Phone adapter's log lines, used to notice dialled numbers | Home only |

Forward only 443 and the VPN port on the router. Every other port trusts the home network.

Live updates have no port of their own. They use `/ws` on whichever port the page came from.

### Development

| Port | What |
|---|---|
| 3111 | Vite, the page you open |
| 3112 | The development server behind it |

They come from `app.ports` in `system.yml`, per environment. The old webhook port, 3119, is no longer used.

## Ports on devices

The station connects to these, over the home network.

| Device | Port | What |
|---|---|---|
| Android kiosk app | 8780 TCP | Control: load a page, volume, updates. Needs the device's credential |
| Android kiosk app | 8781 TCP | Lifeline: recovery when the app itself is down. Needs its own credential |
| Android phone app | None | `control.bind: none`. The phone calls the station instead |
| Android, in development | 5555 TCP | ADB over Wi-Fi. It can close again after a restart |
| Android microphone bridge | 8765 TCP | On the device itself only |
| Fully Kiosk, where still used | 2323 TCP | Its remote control |
| Garage sensor bridge | 3000 TCP | Its status and actions |
| Speaker hub | 8080 TCP | Its API |
| IR and RF blasters | 80 TCP | `GET /send?code=…`, with no sign-in |
| Receipt and label printers | 9100 TCP | Raw printing |

Other boards open no connection for the station to use. They connect out to `/ws` or the API.

## Where each address is set

| Setting | Where |
|---|---|
| Services the station calls (Home Assistant, Plex, printers) | `data/system/config/services.yml`, one full URL per environment |
| The station's own ports | `app.ports` in `data/system/config/system.yml` |
| The page address the station gives to Android screens | `daysideHost` in the household's `hardware/devices.yml` |
| An Android screen | `webview.startUrl` and `station.find` in its device file. Needs a new build |
| A Linux screen | `KIOSK_URL` in `/etc/dayside/kiosk.env` |
| An ESP32 board | The host and port in its config. Needs a new flash |
| The second door | `DAYSIDE_TLS_DIR` and `DAYSIDE_TLS_PORT` in the container |

## Changing something

**The server's address.** Linux and Android screens find it by themselves. Then change, by hand: the router's reservation
and port forwards, every `hosts` line, `services.yml` where it holds that address, the VPN's DNS, and each ESP32 board.

**The station's name.** Get the certificate for the new name first and keep the old name working. Move screens one at a
time ([Changing a screen's address](finding-the-station.md#changing-a-screens-address)), then webhooks, bookmarks and
boards. Remove the old name when its proxy log shows no more requests.

## When something cannot connect

| Seen | Likely cause |
|---|---|
| Works at home, fails when the internet is down | The device uses public DNS. Add our app's `station.find`, or a `hosts` line |
| Slow at home, or refused with a Cloudflare page | It is going out through Cloudflare. Check with the `curl` line above |
| Refused away from home | Not on the VPN or an approved address |
| No microphone, MIDI or sign-in on a page | Opened as `http://{server-ip}:3111`. Use the name |
| One container cannot reach the station by name | Use `dayside-station:3111`, or add the name to that container's hosts |
