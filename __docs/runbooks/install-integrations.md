# Connecting existing services to a new install

This checklist is for an agent finishing a Dayside Station install for a user who already runs services such as Plex, Audiobookshelf, Immich or Home Assistant in Docker. It assumes the server boots with the [starter configuration](../configuration/starter/README.md) and the admin password is set. Each section below covers one service with the same five steps: find its URL, ask the user for its credential, write both into Dayside Station's data folder, prove the credential works against the service itself, then confirm Dayside Station sees it.

**Plex and Immich can be connected without editing files.** Open Admin > System > Integrations and choose the service, or use `dscli connections` (the token or key is read from standard input, never an argument):

```bash
dscli connections test plex --url http://plex:32400 < token-file
dscli connections connect plex --url http://plex:32400 --allow-write < token-file
```

Both check the credential with a real read before saving: the Immich account, or the Plex libraries. A refused replacement leaves the working connection in place. A change takes effect after a restart. A connection with more than one address, or with more than a token in its credential file, counts as set up by hand and is only shown. So does one whose credentials come from an external secret store. For those, and for the other services, use the steps below.

## Before you start: one Docker network

Dayside Station reaches each service by its container name (`http://plex:32400`), and container names resolve only between containers on the same Docker network. Find the network the services use:

```bash
docker network ls
docker inspect <service-container> --format '{{json .NetworkSettings.Networks}}'
```

To join Dayside Station to that network without editing the downloaded `compose.yaml`, put a `compose.override.yaml` beside it (Compose reads it automatically):

```yaml
services:
  dayside-station:
    networks:
      - default
      - services

networks:
  services:
    external: true
    name: <network name from docker network ls>
```

Then `docker compose up -d`. A `docker network connect` made by hand works too, but is lost when the container is recreated.

If `docker inspect` shows `"host"` as a service's network (common for Plex and Home Assistant), it has no container-name address. Use the Docker host's LAN address and the service's port instead, for example `http://<host-ip>:32400`.

Run every test `curl` below from inside the Dayside Station container, so it resolves names the way Dayside Station does. The image includes `curl`:

```bash
docker exec dayside-station curl -s <url>
```

## Where the settings go

| What | File | Form |
|---|---|---|
| Service URL | `data/system/config/services.yml` | `<service>: { docker: <full URL> }` |
| Credential | `data/household/auth/<service>.yml` | `token: <credential>` |
| Listing in the admin pages (and, for Home Assistant, the connection itself) | `data/household/integrations.yml` | `<category>: [{ provider: <service> }]` |

Notes on these files:

- In `services.yml`, each service maps an environment name to a full URL, including the scheme and port. The container always runs with the environment name `docker`, so use that key. A `default:` key is used when no `docker:` key exists.
- The server reads `services.yml`, the auth files and `integrations.yml` once, at boot. **Restart Dayside Station after changing any of them**: `docker compose restart dayside-station`. `POST /api/v1/system/reload` does not cover these files.
- Keep the auth files readable only by their owner (`chmod 600`). They hold live credentials.

All the `services.yml` entries from this checklist together look like this (keep only the services the user runs):

```yaml
plex:
  docker: http://plex:32400
audiobookshelf:
  docker: http://audiobookshelf:80
immich:
  docker: http://immich_server:2283
homeassistant:
  docker: http://homeassistant:8123
```

## Confirming Dayside Station sees a service

```bash
curl -s http://localhost:3111/api/v1/admin/integrations
```

Run this on the Docker host; callers on private network addresses are trusted as administrators, so no token is needed. The answer is `{"integrations":[...]}`, one entry per service, for example:

```json
{"provider": "plex", "category": "media", "config": {"provider": "plex"}, "url": "http://plex:32400", "hasAuth": true}
```

Look for the right `url` and `hasAuth: true`. Know what this list does and does not tell you:

- It lists Plex and Immich always, and other services only when `data/household/integrations.yml` names them under a category holding a list, such as `audiobooks: [{provider: audiobookshelf}]`. Another service configured only in `services.yml` and its auth file works but does not appear.
- It reads the files on every request, so it reflects an edit before the restart that puts the edit into effect.
- `hasAuth` means only that `data/household/auth/<service>.yml` exists. It does not check the credential; the per-service test `curl` does that.
- Ignore `POST /api/v1/admin/integrations/<service>/test`. It is not implemented and always answers `"status": "untested"`. For Plex and Immich, `GET /api/v1/admin/integrations/<service>/connection` checks the saved connection.

After the restart, the boot log records which `integrations.yml` services were connected:

```bash
docker compose logs dayside-station | grep integrations.loaded
```

`integrations.yml` with every service in this checklist:

```yaml
media:
  - provider: plex
home_automation:
  - provider: homeassistant
gallery:
  - provider: immich
audiobooks:
  - provider: audiobookshelf
```

Only `media` and `home_automation` are categories the server acts on; Plex, Immich and Audiobookshelf connect without being listed here. The `gallery` and `audiobooks` lines exist so the admin list shows those services. The server logs an `integration.unknown-key` warning for each at boot; it is harmless.

---

## Plex

**Find the URL.** Container name on the shared network, port `32400`: `http://plex:32400`. The official Plex image is often run with host networking; then use `http://<host-ip>:32400`.

**Ask the user for** a Plex token (`X-Plex-Token`). Plex's support article "Finding an authentication token / X-Plex-Token" describes it: in Plex Web, open any library item, choose Get Info, then View XML; the token is the `X-Plex-Token` value at the end of the URL that opens.

**Put it in.**

`data/system/config/services.yml`:

```yaml
plex:
  docker: http://plex:32400
```

`data/household/auth/plex.yml`:

```yaml
token: <the X-Plex-Token>
```

`data/household/integrations.yml` (for the admin list):

```yaml
media:
  - provider: plex
```

**Prove it.**

```bash
docker exec dayside-station curl -s -o /dev/null -w '%{http_code}\n' \
  -H "X-Plex-Token: $TOKEN" http://plex:32400/library/sections
```

Expect `200`. A wrong or missing token gives `401`.

**Confirm Dayside Station sees it.** Restart, then in `/api/v1/admin/integrations` look for `"provider": "plex"` with the URL above and `"hasAuth": true`.

## Audiobookshelf

**Find the URL.** Container name on the shared network. The official image listens on port `80` inside the container (it is often published on another host port, such as 13378; use the container port): `http://audiobookshelf:80`.

**Ask the user for** an Audiobookshelf API token for a user that can see the libraries Dayside Station should read. It is shown under Settings → Users → that user. Newer releases also offer API keys under Settings; either is sent the same way.

**Put it in.**

`data/system/config/services.yml`:

```yaml
audiobookshelf:
  docker: http://audiobookshelf:80
```

`data/household/auth/audiobookshelf.yml`:

```yaml
token: <the API token>
```

`data/household/integrations.yml` (optional, for the admin list):

```yaml
audiobooks:
  - provider: audiobookshelf
```

**Prove it.**

```bash
docker exec dayside-station curl -s \
  -H "Authorization: Bearer $TOKEN" http://audiobookshelf:80/api/me
```

Expect a JSON object describing the user (`id`, `username`, ...). A bad token gives `Unauthorized`.

**Confirm Dayside Station sees it.** Restart. If you listed it in `integrations.yml`, look for `"provider": "audiobookshelf"` with `"hasAuth": true`.

## Immich

**Find the URL.** The server container, port `2283`. Immich's own Compose file names the container `immich_server`; check with `docker ps`: `http://immich_server:2283`.

**Ask the user for** an Immich API key, created under Account Settings → API Keys → New API Key.

**Put it in.**

`data/system/config/services.yml`:

```yaml
immich:
  docker: http://immich_server:2283
```

`data/household/auth/immich.yml`:

```yaml
token: <the API key>
```

The key is `token`, even though Immich calls it an API key.

`data/household/integrations.yml` (optional, for the admin list):

```yaml
gallery:
  - provider: immich
```

**Prove it.**

```bash
docker exec dayside-station curl -s \
  -H "x-api-key: $KEY" http://immich_server:2283/api/users/me
```

Expect a JSON object describing the key's owner (`id`, `email`, `name`, ...). A bad key gives a `401` error object. (`/api/server/ping` answers `{"res":"pong"}` without a key, so it proves the URL but not the key.)

**Confirm Dayside Station sees it.** Restart. If you listed it in `integrations.yml`, look for `"provider": "immich"` with `"hasAuth": true`.

## Home Assistant

Home Assistant connects only when it is declared in `integrations.yml`; the URL and token alone are not enough.

**Find the URL.** Container name on the shared network, port `8123`: `http://homeassistant:8123`. Home Assistant is often run with host networking; then use `http://<host-ip>:8123`.

**Ask the user for** a long-lived access token, created in Home Assistant on the user's profile page, Security tab, under Long-lived access tokens. Home Assistant shows it only once.

**Put it in.**

`data/system/config/services.yml`:

```yaml
homeassistant:
  docker: http://homeassistant:8123
```

`data/household/auth/homeassistant.yml`:

```yaml
token: <the long-lived access token>
```

`data/household/integrations.yml` (required):

```yaml
home_automation:
  - provider: homeassistant
```

**Prove it.**

```bash
docker exec dayside-station curl -s \
  -H "Authorization: Bearer $TOKEN" http://homeassistant:8123/api/
```

Expect `{"message": "API running."}`. A bad token gives `401: Unauthorized`.

**Confirm Dayside Station sees it.** Restart. In `/api/v1/admin/integrations` look for `"provider": "homeassistant"`, `"category": "home_automation"`, `"hasAuth": true`. The `integrations.loaded` boot log line should list `home_automation` under `capabilities`.

## Komga (partial)

Komga support is limited: Dayside Station uses it to proxy Komga page images and as a source for the Feed app. It is not browsable as a content library. Connect it only if the user asks for it.

**Find the URL.** Container name on the shared network, port `25600`: `http://komga:25600`.

**Ask the user for** a Komga API key, created in Komga's account settings.

**Put it in.**

`data/system/config/services.yml`:

```yaml
komga:
  docker: http://komga:25600
```

`data/household/auth/komga.yml`:

```yaml
token: <the API key>
```

**Prove it.**

```bash
docker exec dayside-station curl -s -o /dev/null -w '%{http_code}\n' \
  -H "X-API-Key: $KEY" http://komga:25600/api/v1/libraries
```

Expect `200`. A bad key gives `401`.

**Confirm Dayside Station sees it.** Komga has no category in `integrations.yml` that the server acts on, so it does not appear in the admin list unless you add one for display. Restart and rely on the test above.

## Not supported

Jellyfin has no adapter in Dayside Station. Do not configure it.
