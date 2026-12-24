# Hardware check

`/admin/household/hardware-check` walks a person around the house with a phone. It names a device and what to do with
it, and ticks it off when Station receives that device's own signal. Use it after replacing software or hardware, or to
find what stopped working.

The household writes the checklist in `hardware/checks.yml`:

```yaml
checks:
  - id: sample-bike            # letters, digits, - and _; the answers are kept under it
    place: Garage              # the page groups by this, in the order first seen
    name: Exercise bike
    do: Pedal for ten seconds.
    help: Spin the crank once to wake the sensor.    # optional
    awake: { type: ant, deviceId: [12345, "12345"] } # optional: the device is heard, but this proves nothing
    seen: { type: ant, deviceId: [12345, "12345"], data.CalculatedCadence: { min: 1 } }
  - id: sample-light
    place: Garage
    name: Reading light
    do: Press the switch.
    ask: Did the light come on?                      # no `seen`: the person answers
```

`seen` is matched against three things: messages devices send Station, messages Station publishes (with their `topic`),
and log events as `{ log: <event name>, data, context }`. Every path must match. A value matches itself, a list matches
any of its values, `{min, max}` a number, and a nested block a nested message or one entry of a list
(`2_domains/devices/hardwareCheck.mjs`).

Station listens all the time, so each check shows when it last worked in normal use. While a round is open, a waiting
check passes by itself. A person's answer is not overruled by a later signal; tapping the device asks for it again.
The round and the last-worked times are kept in `hardware/check-results.yml`.

The page and its API (`GET /api/v1/fleet/checks`, `POST /api/v1/fleet/checks/start`, `POST /api/v1/fleet/checks/:id`)
are for the installation owner: `installation.fleet.read` and `installation.fleet.write`.
