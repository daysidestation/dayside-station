# Device inventory and audit

`dscli device` answers two questions from a terminal: what do we have, and is each device ours and trusted? These
commands only read. [Working a screen](commands.md) has the others. The list is the [device registry](registry.md), the same answer as the Devices page.

| Command | Answers |
|---|---|
| `dscli device list [--role ROLE]` | Every device: what it is, what it can do, its connection and build |
| `dscli device peripherals` | What is attached to the relays, hubs and terminals |
| `dscli device show ID` | Everything the registry knows about one |
| `dscli device status [ID]` | How each one is, and what is wrong with it |
| `dscli device logs ID [--q WORDS] [--hours N] [--lines N]` | Its newest log events, or a terminal's own service log |
| `dscli device keys [ID]` | Which screens are paired, and each phone's keys |
| `dscli device audit [ID] [--hours N]` | Whether each one passes, and why not |

## What a device is

| Role | What it is |
|---|---|
| `terminal` | Runs our app or shows our pages, and people use it: a phone, tablet, TV or kiosk |
| `hub` | Runs our software to drive other gear, with nobody in front of it |
| `relay` | A board that joins household hardware to the station |
| `panel` | A paper display that wakes, draws and sleeps |
| `peripheral` | Runs its maker's own software: a speaker, scanner, printer, camera or instrument |

`can` says what it does in plain words: `screen`, `plays media`, `volume`, `power`, `reads barcodes` and so on.

Peripherals come from three places: devices that name what they connect `via`, the gym's sensors, and what a device's
record in `hardware/devices.yml` lists:

```yaml
kitchen-board:
  type: relay
  peripherals:
    scale: Kitchen scale (Bluetooth)
    scanner: { name: Barcode scanner, link: Bluetooth }
```

`notRecorded` names each relay with nothing listed. NFC tags and stickers are not included: they are things a reader
reads, set up in [triggers](../trigger/schema.md).

## The audit

A device passes when all three hold:

1. **Build.** It runs one of our builds and says which. `unlisted` passes: with no newest build on record, nothing
   shows that it is old.
2. **Trust.** It holds a key this server knows, and made no call in its own name without one.
3. **Scope.** The key says which device it is. Scope says whom it speaks for: one person, from `owner` on its record,
   or the household. A phone with no owner fails. A shared tablet, kiosk or room screen belongs to the household. See
   [who a device belongs to](ownership.md).

| Device | Its key |
|---|---|
| Phone | A confirmed [device key](../device-trust/README.md) |
| Shared screen | A [paired screen](../iam/shared-screens.md) |
| Playback hub, garage sensors, tag reader (through Home Assistant), paper panels | A [service key](../iam/background-services.md) |
| Other relays | None exists yet, so they fail |

`trust.ok` is `null` when nothing shows whether it holds its key. Two examples are a panel, because all panels share one
key, and a service the server has not seen. That is not a pass.

Calls without a key come from [warning mode](../iam/warning-mode.md), so it must be on. After a fix, use `--hours 1` to
leave out what came before it. An idle device makes no calls, so use it first. `unread` lists each fact that could not be
read, and a device never passes on one of those.

The audit does not test the credentials the station uses to control an Android screen. Those are in
[Android authentication](../android/README.md#authentication).

## From another computer

On the server nothing needs setting. Elsewhere:

```sh
export DSCLI_BACKEND_URL=http://station.example:3111
export DSCLI_SERVER="ssh server.example docker exec -u node dayside-station"
export DSCLI_LOG_STORE_URL=http://logs.example:9428
```

`DSCLI_SERVER` runs `screen-key list` and `device-keys list` there. Neither prints a key.
