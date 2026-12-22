# Demo household

A complete household of fictional people, so Dayside Station can be shown, tested and demonstrated without anyone's real data. The people are the March family from *Little Women* (Louisa May Alcott, 1868), a public-domain work.

| Username | Name | Who | Type | Group |
|---|---|---|---|---|
| `marmee` | Marmee | Mother, runs the household (administrator) | owner | primary |
| `father` | Father | Father | adult | primary |
| `meg` | Meg | Eldest daughter, 16 | child | primary |
| `jo` | Jo | Second daughter, 15: writer, bike workouts | child | primary |
| `beth` | Beth | Third daughter, 13: piano | child | primary |
| `amy` | Amy | Youngest daughter, 12: drawing, saves her coins | child | primary |
| `demi` | Demi | Nephew, 4: preschool apps | child | family |
| `daisy` | Daisy | Niece, 4, Demi's twin: preschool apps | child | family |
| `aunt-march` | Aunt March | Great-aunt: visits, watches media | adult | family |

Ages are set relative to 2026 so every feature has someone to use it.

## Files

`data/` has the same layout as the `data/` folder the Compose file mounts into the container. Every file is a template named `<name>.example.yml`. Rendering copies the tree, renames each one to `<name>.yml`, and fills in every `{{VARIABLE}}` from a values file.

| Variable | Used in | Example |
|---|---|---|
| `HOUSEHOLD_NAME` | `household/household.yml` | `The March Family` |
| `TIMEZONE` | `system/config/system.yml` | `America/New_York` |
| `PUBLIC_HOST` | `system/config/domains.yml`, `household/hardware/devices.yml` | `dayside.example.com` (the name people open in a browser) |
| `LAN_HOST` | `system/config/domains.yml` | `192.0.2.20:3111` (host and port on the LAN; use your server's own address) |

Also included: a kitchen display at `/screen/kitchen` (`household/screens/kitchen.yml`) built only from widgets that need no outside service, an empty device list, an empty job list (`system/config/jobs.yml`; every job reaches an outside service), and the player config (`household/player/config.yml`: automatic quality step-down and the playback context, see [Playback quality](../../reference/player/playback-quality.md#playback-context)), and the Library page (`household/media/config.yml` with `household/media/library.yml`: shelves of the household's libraries grouped by use, see [Library](../../reference/media/library.md)).

## Render it

```bash
cat > demo.values <<'EOF'
HOUSEHOLD_NAME=The March Family
TIMEZONE=America/New_York
EOF

bash tools/config/render-examples.sh __docs/configuration/demo/data ./data demo.values
```

The script refuses to write into a `data/` folder that already holds files, and fails if any `{{VARIABLE}}` is left without a value. It renders static install configuration only. To fill the calendar and journals with current synthetic activity, run:

```bash
node tools/config/seed-demo-activity.mjs --data-dir ./data
```

The seeder uses a fixed bank of written entries and covers 14 days either side of the household's current date. Run it again on a later day to move the activity forward: it replaces only the entries it wrote. It refuses to run unless the data folder holds the demo's `demo-seed.marker`, so it cannot write into an ordinary household. `--seed` and `--today` make a run repeatable, and `--dry-run` prints counts without writing.

Then start the container and sign in as `marmee` after setting her password (see [Starter configuration, step 3](../starter/README.md#3-set-the-administrators-password)).

## Adding to it

When a feature gains an example configuration, add it here as `<name>.example.yml` at the path the server reads, with `{{VARIABLE}}` for anything that differs between installs (addresses, time zones, credentials). List each new variable in the table above. Never put real names, addresses, device IDs or credentials in these files: they are public.
