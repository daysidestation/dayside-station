# Installing Dayside Station

This guide installs the Dayside Station server with Docker Compose. It is written so that a person or an AI coding agent can follow it step by step. If you are a person, you can hand it to your agent: "install Dayside Station by following `__docs/runbooks/installation.md`".

It assumes the machine already runs Docker, and usually already runs some of the services Dayside Station connects to: Plex, Audiobookshelf, Immich, Home Assistant.

Two companion pages hold the detail; this guide links to them at the right step:

- [Starter configuration](../configuration/starter/README.md): the three data files a new install needs.
- [Integration checklist](install-integrations.md): connecting each existing service.

## For agents: what to ask, what to decide

Ask the human (and wait for the answer):

- Where the install should live: a new folder, or a service block added to their existing Compose stack.
- Each `# ASK:` value in the starter files: time zone, household name, admin username, admin display name.
- The admin password. Let them type it, or take it into a shell variable; never write it to a file or leave it in shell history.
- Which of their services to connect, and the credential (token or API key) for each.
- Before exposing Dayside Station beyond the LAN: how they want it protected (see [step 3](#3-decide-how-it-is-reached)).

Decide yourself, and report what you chose:

- The host port (3111 unless taken).
- Which Docker network to join, from `docker network ls` and `docker inspect`.
- Each service's URL, from its container name and container port.

Stop and ask rather than guess if a command fails in a way this guide does not cover.

## Requirements

| | |
|---|---|
| Host | A machine that stays on: home server, NAS, mini PC. Dayside Station runs schedules and serves room displays, so a desktop that sleeps is a poor fit. |
| CPU | The published image is `linux/amd64` only. On ARM (Raspberry Pi, ARM NAS), build the image from a checkout (see [Troubleshooting](#troubleshooting)); this has not been tested. |
| Memory | 2 GB free to run. Building the image yourself needs more: the frontend build alone is given a 4 GB heap. |
| Docker | Docker Engine with the Compose v2 plugin (`docker compose`, not `docker-compose`). |
| Disk | About 1 GB plus your data. |

## 0. Check the preconditions

```bash
docker compose version          # must print v2.x or later
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Ports}}'
docker network ls
```

From that output, note:

- whether any container already publishes port 3111 (if so, pick another host port in step 2);
- which media and home services are running (`plex`, `audiobookshelf`, `immich_server`, `homeassistant`, or similar names) and which network they share;
- whether the human keeps their services in one Compose project (look for a `compose.yaml` or `docker-compose.yml` they point you to).

## 1. Get the Compose file

**Option A: a folder of its own** (simplest).

```bash
mkdir -p ~/dayside && cd ~/dayside
mkdir -p data media
curl -fLO https://raw.githubusercontent.com/daysidestation/dayside-station/main/tools/docker/compose.yaml
```

After the first stable release, the same file is attached to every release as `https://github.com/daysidestation/dayside-station/releases/latest/download/compose.yaml`.

**Option B: add it to an existing stack.** Copy the `dayside-station` service block from [`tools/docker/compose.yaml`](../../tools/docker/compose.yaml) into their Compose file. The volume paths `./data` and `./media` are relative to that Compose file, so either create `data/` and `media/` beside it or change the paths to a folder of your choice. Keep `container_name: dayside-station`; the commands in this guide use it.

The rest of this guide calls the folder holding the Compose file the *project folder*.

## 2. Set the channel and port

Create `.env` in the project folder:

```bash
DAYSIDE_CHANNEL=beta
DAYSIDE_PORT=3111
```

`DAYSIDE_CHANNEL=beta` is required for now. The Compose file defaults to the `stable` image tag, which does not exist until the first stable release. The `beta` tag is published nightly from `main` (see [Releasing](releasing.md#versions-and-channels)), but the image may not be public yet. If `docker compose pull` in step 5 is denied, build the image from a checkout instead, as described under [Troubleshooting](#pull-denied). In Option B, put these values in the existing stack's `.env`, or write the image tag and port into the service block directly.

**Join the services' Docker network.** Dayside Station reaches services by container name, which only works on a shared network. Add a `compose.override.yaml` as described in the integration checklist, [Before you start: one Docker network](install-integrations.md#before-you-start-one-docker-network). In Option B, add the network to the service block instead.

## 3. Decide how it is reached

By default Dayside Station is reachable on the LAN at `http://<host>:3111`. Keep it that way unless the human asks otherwise.

> **Security: do not put Dayside Station on the internet behind a plain reverse proxy.**
>
> Network location never grants membership or administrator privileges. Keep the port private and confirm it cannot be reached from the internet over IPv4 or IPv6. Docker-published ports can bypass host firewalls. On a host with a public address, publish on the LAN address only (`"<lan-ip>:3111:3111"` in Compose).
>
> Ask which direct LAN and VPN ranges should share room displays, which layouts to share, and which gateway or proxy addresses can mask other clients. Leave sharing disabled until these are known. For off-site access, use a VPN or an authenticated gateway.

## 4. Add the starter configuration

Follow [Starter configuration, step 1](../configuration/starter/README.md#1-copy-the-files): copy the starter `data/` files into the project folder's `data/`, rename `data/users/admin` if the admin username is not `admin`, and answer each `# ASK:` comment.

The values to ask for:

| File | Ask |
|---|---|
| `data/system/config/system.yml` | The household's time zone (an IANA name such as `America/Chicago`). |
| `data/household/household.yml` | The household's name; the admin username (lowercase, no spaces). |
| `data/users/<username>/profile.yml` | The same admin username; the name Dayside Station shows for the admin. |

Do not create `data/system/config/auth.yml`; the server writes it on first boot.

Use the starter files as they are rather than writing YAML from scratch. The admin pages at `/admin` are where configuration is meant to happen; they are still being finished, so credentials and some settings are still edited as files.

The container's entrypoint changes the owner of everything under `data/` and `media/` to the container's `node` user (uid 1000) at each start. If you edit files on the host afterwards and get "permission denied", use `sudo` or edit through `docker exec`.

## 5. Start and wait for it to be healthy

```bash
docker compose pull
docker compose up -d
```

If the pull is denied or the manifest is unknown, the image is not public yet: [build it from a checkout](#pull-denied), then run only `docker compose up -d`.

The first boot can take up to 6 minutes. The image's health check allows a 360-second start period, and the container reports `starting` until the server answers. Wait for `healthy`:

```bash
for i in $(seq 1 45); do
  s=$(docker inspect --format '{{.State.Health.Status}}' dayside-station)
  echo "$s"; [ "$s" = healthy ] && break; sleep 10
done
```

Then check the API:

```bash
curl -s http://localhost:3111/api/v1/ping
# {"ok":true,"timestamp":...}
```

Use the host port from `.env` if it is not 3111. `GET /api/v1/status` gives more detail. `/api/v1/health` is the Health app, not a liveness check.

If it is not healthy after 6 minutes, read the logs (see [Troubleshooting](#troubleshooting)).

## 6. Claim the admin account

```bash
curl -s http://localhost:3111/api/v1/auth/setup-status
# {"needsSetup":true}
```

Set the admin's password with `POST /api/v1/auth/claim`, exactly as in [Starter configuration, step 3](../configuration/starter/README.md#3-set-the-administrators-password), which also lists the error answers. Claim works once; afterwards `setup-status` returns `{"needsSetup":false}`.

Ask the human to sign in at `http://<host>:3111/admin` with that username and password, and confirm it works.

## 7. Connect their services

For each service the human wants connected, follow its section of the [integration checklist](install-integrations.md): Plex, Audiobookshelf, Immich and Home Assistant are supported; Komga partly; Jellyfin is not. Each section shows where the URL and credential go and a `curl` that proves the credential works.

The server reads these files only at boot. After adding or changing them, restart:

```bash
docker compose restart dayside-station
```

Then wait for `healthy` again as in step 5, and confirm with `curl -s http://localhost:3111/api/v1/admin/integrations`.

## 8. Verify and report to the human

Check:

- [ ] `docker inspect --format '{{.State.Health.Status}}' dayside-station` prints `healthy`.
- [ ] `curl -s http://localhost:3111/api/v1/ping` returns `{"ok":true,...}`.
- [ ] `curl -s http://localhost:3111/api/v1/auth/setup-status` returns `{"needsSetup":false}`.
- [ ] The human signed in at `/admin`.
- [ ] For each connected service, its test `curl` passed and `/api/v1/admin/integrations` shows the right `url` and `"hasAuth": true`.

Then tell the human:

- the URL to open (`http://<host>:<port>/admin`), and from which devices it works;
- the admin username (never repeat the password);
- the image channel (`beta`) and how to update (below);
- which services are connected, which they declined, and which failed and why;
- how it is exposed, and the reverse-proxy warning from step 3 if they plan to reach it from outside;
- anything left to do, such as services that need credentials they did not have at hand.

## Updating

Back up `data/` first; it holds all configuration and history.

```bash
cp -a data "data-backup-$(date +%Y%m%d)"
docker compose pull
docker compose up -d
```

Then wait for `healthy` as in step 5. When a stable release exists, the human can switch to it by setting `DAYSIDE_CHANNEL=stable` in `.env`.

## Room displays

After first boot, edit `network_access` in `data/system/config/auth.yml` for each verified household ID. Fresh installations start with empty lists. For example, to share only the office layout at `/screen/office` with direct clients on two approved networks, adapt these example addresses and the household ID.

```yaml
network_access:
  default:
    revision: 1
    lan: ["192.168.8.0/24"]
    vpn: ["fd42::/64"]
    excludedPeers: ["192.168.8.1"]
    views: ["office"]
```

Use disjoint network CIDRs and exclude every gateway, reverse proxy or Docker bridge address that can appear as the client. Forwarded requests cannot qualify for sharing. Increment the revision whenever policy changes and restart the server. A shared display requires no device ID. Personal apps and administration still require sign-in.

- **Android tablet or TV.** Build the DaysideStation Android app for the device with its start URL and install it ([Android builds](../../_extensions/dayside-android/README.md), sections Build and Add a device). Then add the device to `devices.yml` with `content_control.provider: dayside-android` (see [The `dayside-android` provider](../reference/integrations/adb.md#the-dayside-android-provider)).
- **Mini PC.** Chromium or Firefox in kiosk mode pointed at the room route.

## Troubleshooting

- **`starting` or `unhealthy` in the first 6 minutes.** Normal on first boot; keep waiting.
- **Logs.** `docker logs dayside-station --tail 100` (or `docker compose logs dayside-station`). A configuration problem prints `Config validation failed:` followed by each error and the files that were checked.
- **Every route answers 500 "Application not configured".** `data/system/config/system.yml` is missing. Redo step 4.
- **The container exits at boot.** Usually `household.yml` names a user with no `data/users/<username>/profile.yml`, or `head` is not one of `users`. The log says which.
- <a id="pull-denied"></a>**`docker compose pull` fails with "denied" or "manifest unknown".** The image is not available to pull: the package may still be private, no nightly may have run yet, the channel may be `stable` (no stable release yet), or the host is ARM. Build the image from a checkout under the same name, then run `docker compose up -d` without pulling:

  ```bash
  git clone https://github.com/daysidestation/dayside-station.git
  cd dayside-station
  docker build -f tools/docker/Dockerfile -t ghcr.io/daysidestation/dayside-station:beta .
  ```

- **Port already in use.** Set another `DAYSIDE_PORT` in `.env` and run `docker compose up -d` again.
- **A service shows in the integration list but does not work.** See the checks in the [integration checklist](install-integrations.md#confirming-dayside-sees-a-service); `hasAuth` only means the credential file exists.

## Help

- Issues: <https://github.com/daysidestation/dayside-station/issues>
- [Configuration reference](../reference/core/configuration.md)
