# Starter configuration

For an install with an empty `data/` folder, the server's own setup page creates these files: see [Installation, step 4](../../runbooks/installation.md#4-create-the-household). Use this folder to write them by hand instead.

The smallest configuration a new install needs to boot. The `data/` folder here has the same layout as the `data/` folder the Compose file mounts into the container (`./data` → `/usr/src/app/data`), so you can copy it as is.

Every value the user has to choose is marked with a `# ASK:` comment that holds the question to put to them. Ask each one, write the answer in place, and keep the answers consistent where two files name the same thing (the admin username appears in all three).

## The files

| File | What it is |
|---|---|
| `data/system/config/system.yml` | System settings. Must exist, or every route answers 500 "Application not configured". Holds the time zone; the container also sets its `TZ` from it at start. |
| `data/household/household.yml` | The household. The folder `household/` is the household with id `default`. `head` and `users` are required; every name in `users` needs a profile, and `head` must be one of them. If this check fails, the server exits at boot. |
| `data/users/admin/profile.yml` | The administrator. The folder name is the username. `roles: [sysadmin]` grants every app, including the admin pages. |

Folders under `data/users/` whose names start with `.` or `_`, or that are named `example`, are skipped.

The server writes `data/system/config/auth.yml` (the role map and the signing secret for sessions) itself on first boot. Do not create it.

## 1. Copy the files

From the Compose project folder (the one holding `compose.yaml`, `data/` and `media/`), with `<checkout>` standing for a checkout of this repository:

```bash
mkdir -p data
cp -R <checkout>/__docs/configuration/starter/data/. ./data/
```

The trailing `/.` copies the contents of the starter `data/` into your `data/`. Without it, `cp -R` creates `data/data/` when `data/` already exists.

If the user chose a username other than `admin`, rename the folder to match:

```bash
mv data/users/admin data/users/<username>
```

Then answer the `# ASK:` questions in the three files and start the container (`docker compose up -d`).

## 2. Check that it booted

```bash
curl -s http://localhost:3111/api/v1/ping
# {"ok":true,"timestamp":...}

curl -s http://localhost:3111/api/v1/auth/setup-status
# {"needsSetup":true}
```

If `ping` does not answer, read `docker compose logs dayside-station`. A configuration problem is printed as `Config validation failed:` followed by each error and the files that were checked.

## 3. Set the administrator's password

`needsSetup` is `true` until some user has a password. Setting the first password needs a one-time code, so nobody else who can reach the server can claim it first. Create the code on the machine that runs the container:

```bash
docker compose exec -u node dayside-station node tools/cli/setup-code.cli.mjs
# Username:   admin
# Setup code: <code>
```

The code works once, for 15 minutes. Five wrong tries cancel it; run the command again for a new one. Add `--username <name>` if more than one profile has the `sysadmin` role.

The user can now open `http://<host>:3111/admin` and enter the code with a password they choose. To do the same from a shell:

```bash
curl -s -X POST http://localhost:3111/api/v1/auth/claim \
  -H 'Content-Type: application/json' \
  -d '{"username": "admin", "code": "<setup code>", "password": "<password the user chose>"}'
# {"token":"..."}
```

Let the user type the password, or pass it from a variable; do not leave it in shell history or in a file. The answer is a session token. Other answers:

| Status | `code` | Meaning |
|---|---|---|
| 400 | `missing_fields` | The username, code or password is missing. |
| 400 | `invalid_password` | The password has fewer than 8 characters or more than 72 bytes. |
| 403 | `invalid_code` | The code or username does not match. |
| 403 | `expired_code`, `no_live_code` | Create a new code. |
| 403 | `administrator_required` | The profile is gone or no longer has the `sysadmin` role. |
| 403 | `setup_complete` | A user already has a password. Claim works only once. |

The password is stored as a hash in `data/users/<username>/account/login.yml`. After this, `setup-status` returns `{"needsSetup":false}` and the user can sign in at `http://<host>:3111/admin`.

## 4. Connect the user's services

Integration settings go in two more places:

- `data/system/config/services.yml`: the URL of each service
- `data/household/auth/<service>.yml`: its credential

Follow the [integration checklist](../../runbooks/install-integrations.md) for each service the user runs.
