# Installing Dayside Station

This guide installs the Dayside Station server with Docker Compose. It is written so that a person or an AI coding agent can follow it step by step. If you are a person, you can hand it to your agent: "install Dayside Station by following `__docs/runbooks/installation.md`".

It assumes the machine already runs Docker, and usually already runs some of the services Dayside Station connects to: Plex, Audiobookshelf, Immich, Home Assistant.

These companion guides cover configuration, integrations and optional content.

- [Starter configuration](../configuration/starter/README.md): the three data files a new install needs.
- [Integration checklist](install-integrations.md): connecting each existing service.
- [Cold start](cold-start.md) covers optional starter packs and isolated demo rehearsals.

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
> The server treats every request from a private or loopback address (10.x, 172.16–31.x, 192.168.x, 127.x, `::1`) as a system administrator, with no sign-in. On the LAN that means any device that can reach the port has full admin access. Behind a reverse proxy (Nginx Proxy Manager, Traefik, Caddy, Cloudflare Tunnel), every request arrives from the proxy's private address, so **anyone who can reach the proxy gets admin access to the house**.
>
> Docker-published ports bypass host firewalls such as ufw, and a connection that goes through Docker's userland proxy (IPv6, or a hairpin connection) arrives from the bridge gateway, a 172.x address, so it is trusted too. Do not assume the port is private: **confirm** it cannot be reached from the internet over IPv4 or IPv6. On a host with a public address, publish the port on the LAN address only (`"<lan-ip>:3111:3111"` in the Compose file).
>
> If the human wants access from outside the LAN, put an authentication layer in front that stops unauthenticated requests before they reach Dayside: a VPN such as Tailscale or WireGuard, Cloudflare Access, Authelia, or Authentik. Anyone who passes that layer is a full system administrator, so its allow-list must hold only the household's admins. Tell the human this before setting anything up, and let them choose.

## 4. Create the household

**In the browser (usual way).** Leave `data/` empty and run `docker compose up -d`. While `data/` is empty, the server offers only its setup page, and `docker compose ps` shows the container as `starting` or `unhealthy`. That is expected until the household exists.

Ask the human which username the administrator should have (lowercase), then create a one-time setup code:

```bash
docker compose exec -u node dayside-station node tools/cli/setup-code.cli.mjs --username <username>
```

Give the human the code and `http://<host>:3111/setup`. They enter the code, their name, birth year, household name, time zone and a password they choose. The code works once, for 15 minutes; five wrong tries cancel it. The server then starts normally and opens **App setup** in Admin, where they turn apps on and answer each app's questions. People are added in **Members**. App setup never changes a settings file somebody edited by hand. Continue at step 5 and skip step 6.

If an existing station shows this page, its data folder is missing or not mounted. Stop and fix the mount; do not set it up again.

**From files.** To write the configuration yourself, follow [Starter configuration, step 1](../configuration/starter/README.md#1-copy-the-files): copy the starter `data/` files into the project folder's `data/`, rename `data/users/admin` if the admin username is not `admin`, and answer each `# ASK:` comment.

The values to ask for:

| File | Ask |
|---|---|
| `data/system/config/system.yml` | The household's time zone (an IANA name such as `America/Chicago`). |
| `data/household/household.yml` | The household's name; the admin username (lowercase, no spaces). |
| `data/users/<username>/profile.yml` | The same admin username; the name Dayside Station shows for the admin. |

Leave `data/system/config/auth.yml` to the server on a new installation. It creates this file on first boot. If an existing station stops with an authentication configuration error, [recover its settings](#recover-authentication-settings).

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

Only for a household written from files in step 4.

```bash
curl -s http://localhost:3111/api/v1/auth/setup-status
# {"needsSetup":true}
```

Create a one-time setup code and set the admin's password with it, exactly as in [Starter configuration, step 3](../configuration/starter/README.md#3-set-the-administrators-password), which also lists the error answers. Claim works once; afterwards `setup-status` returns `{"needsSetup":false}`.

Ask the human to sign in at `http://<host>:3111/admin` with that username and password, and confirm it works.

After signing in, the owner can [follow the optional setup guide](../reference/onboarding/README.md) or [install starter content](cold-start.md#install-starter-content) without connecting an external media library. Skip the private demo stages for an owner installation.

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

Any browser on the LAN can show a Dayside Station screen at a room route such as `http://<host>:3111/office`, `/tv` or `/fitness`. This is optional and not part of the install.

- **Android tablet or TV.** Build the DaysideStation Android app for the device with its start URL and install it ([Android builds](../../__platforms/android/README.md), sections Build and Add a device). Then add the device to `devices.yml` with `content_control.provider: dayside-android` (see [The `dayside-android` provider](../reference/integrations/adb.md#the-dayside-android-provider)).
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

### Recover authentication settings

Startup stops if it cannot read or verify the authentication settings, or if an alternate `auth.yaml` would make creation or repair ambiguous. If `auth.yml` is complete, startup uses it, warns about the extra file and leaves both untouched. **Do not delete or empty the file to force a restart.** A missing file triggers fresh defaults and a new signing secret.

1. Run `docker compose stop dayside-station`. Verify the data mount and privately back up both versions if present. Keep their contents out of logs, tickets and Git.
2. In `data/system/config/`, identify this station’s last working settings. If both files exist, compare them privately against a known good backup. Keep the station stopped if you cannot identify the correct version. Restore or rename the verified file to `auth.yml` and move any extra copy outside the data folder.
3. Check that the file contains a YAML mapping. When present, `roles`, `household_roles`, `app_routes` and `jwt` must be mappings, and `jwt.secret` must be a string. Startup fills missing or null blocks and generates a secret if it is absent, null or the empty string. Quote numeric-looking secrets so YAML keeps them as strings. Preserve the original secret and access settings.
4. Check that the service can read the file and save any repairs without widening permissions. Run `docker compose start dayside-station`, then [check health and the API](#5-start-and-wait-for-it-to-be-healthy).

## Help

- Issues: <https://github.com/daysidestation/dayside-station/issues>
- [Configuration reference](../reference/core/configuration.md)
