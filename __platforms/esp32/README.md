# ESP32 boards

Firmware for the boards that connect household hardware to Dayside Station. Read [Device platforms](../../__docs/reference/core/device-platforms.md) first for records, profiles and builds.

| Folder | Holds |
| --- | --- |
| `targets/<board>/` | One board's PlatformIO project, drivers, README and recovery tools |
| `devices/_example.yml` | Template for a board's build file: what it is, and the steps to install and update it |
| `boards/recipes.mjs` | What each board type offers (pins, serial ports, Bluetooth connections) and the exact library versions |
| `capabilities/` | Code shared between boards |
| `tools/` | Configuration generator, installer and [replacement board steps](tools/README.md) |

The feature code belongs to its app or capability, in `<owner>/esp32/<module>/`. The target holds the hardware side.

## Targets

| Target | Does | Profile | Board | Variants |
| --- | --- | --- | --- | --- |
| [content-barcode-relay](targets/content-barcode-relay/README.md) | Reads media barcodes. Not in use: its scanner moved to the kitchen board | `media-library/barcode` | `m5stack-atom` | `m5-atom` |
| [eink-panel](targets/eink-panel/README.md) | Drives e-paper displays | `screens/eink` | `seeed_xiao_esp32s3` | `e1003`, `e1004` |
| [ir-blaster](targets/ir-blaster/README.md) | Sends infrared commands | `home-control/ir` | `m5stack-atom` | `m5-atom` |
| [kitchen-relay](targets/kitchen-relay/README.md) | Kitchen scale and barcode scanner | `health/scale`, `health/barcode-reader` | `m5stack-atom` | `m5-atom` |
| [obd-relay](targets/obd-relay/README.md) | Vehicle telemetry | `auto/obd` | `esp32dev` | `freematics-oneplus-b`, `freematics-oneplus-b-ble`, `bench-esp32`, `bisect-16mb-nofreematics`, and `native` for tests without a board |
| [omr-relay](targets/omr-relay/README.md) | Reads bubble sheets | `school/omr` | `m5stack-atom` | `m5-atom` |
| [pressure-mat-relay](targets/pressure-mat-relay/README.md) | Pressure mat | `fitness/pressure-mat` | `lolin_c3_mini` | `trampletek-blue` |
| [rf-blaster](targets/rf-blaster/README.md) | Sends 433 MHz commands | `home-control/rf` | `m5stack-atom` | `m5-atom` |
| [rfid2-relay](targets/rfid2-relay/README.md) | RFID reader test shell | `diagnostics/rfid2` | `m5stack-atom` | `m5-atom` |
| [ticalc-relay](targets/ticalc-relay/README.md) | TI calculator link | `school/ticalc` | `m5stack-atom` or `esp32dev` | `m5-atom`, `bench-esp32` |

When a target lists one variant, the record can leave `variant` out. Some targets also have an `-ota` environment for updating a board over Wi-Fi. It is never chosen for you.

## Check a selection

```yaml
schema: 1
id: remote
platform: esp32
board: m5stack-atom
profiles: [home-control/ir]
```

```sh
node tools/cli/device.cli.mjs inspect remote --devices "$DEVICES"
node tools/cli/device.cli.mjs validate remote --devices "$DEVICES"
```

All selected profiles must share one target. The adapter also refuses:

* a pin, serial port or bus the board lacks, or one claimed twice
* more Bluetooth connections than the board allows
* two copies of the same driver, or a library version other than the pinned one
* firmware over the RAM or flash budget

## Build and install

`build` needs PlatformIO Core 6.1.19 from Homebrew and downloads its packages on first use. It keeps them in an ignored folder, `.superpowers/esp32-build`.

The image contains no Wi-Fi password, token or pairing. It waits at startup until those are stored on the board. `build` never flashes.

To build and install in one step, copy [`devices/_example.yml`](devices/_example.yml) to `$DAYSIDE_BASE_PATH/data/household/esp32/<id>.yml` and follow the steps at its top:

```sh
node __platforms/esp32/tools/install.mjs ID --devices "$DEVICES" --out "$OUT" --usb PORT   # first time
node __platforms/esp32/tools/install.mjs ID --devices "$DEVICES" --out "$OUT" --wifi       # later versions
```

The USB install checks the board's MAC, then writes the program and the private values. An update over Wi-Fi sends only the program, which holds no private value. The installer has been used on the e-paper panels. It stops and names the missing value on a board that needs one it cannot supply, such as a paired scanner. For those, follow [Building a replacement board](tools/README.md) for provisioning, then the target's README. Each target's own PlatformIO project can generate a `config.h` that holds secrets. That file is ignored by Git. Keep it that way.

## Add or change a board

1. Add or edit the owner's `module.cpp` and profile. Set `constraints.target` to the folder under `targets/`, and list the pins, serial port, bus, `ble` connections and `driver` it uses.
2. A new board type goes in `boards/recipes.mjs`. Pin every library to an exact version there.
3. Run `npm run test:file -- tests/unit/device`. If a reviewed file or fixed input changed, see [When a check fails](../../__docs/reference/core/device-platforms.md#when-a-check-fails).
4. Compile the affected variants, then test on the real board. A successful build does not prove the hardware works.
