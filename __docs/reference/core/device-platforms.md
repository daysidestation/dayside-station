# Device platforms and peripherals

Start with the software that runs on the device. A kitchen relay runs firmware we build for an ESP32 board. A stock thermal printer accepts ESC/POS over TCP. Both have inventory IDs, but only the relay has a firmware target. Use the printer's name to inspect its protocol and port. Keep its connection details in installation configuration.

## Where to contribute

| Change | Source |
| --- | --- |
| Android shell, payload packaging or independent Android projects | `__platforms/android/` |
| Board recipes, drivers and firmware entry points | `__platforms/esp32/targets/<target>/` |
| Chromium extension packaging | `__platforms/chromium/shell/` |
| Application behavior, including device contributions | `__app_modules/<area>/<app>/`, such as `__app_modules/household/share/chromium/` |
| Reusable features and their independent services | `__capabilities/<name>/`, such as [computer activity](computer-activity.md) |
| Selection, dependency resolution and build adapters | `tools/device/` |

Keep application services and integrations with their owners. Use existing commands in `tools/cli/` to reach them. The [migration snapshot](device-targets.yml) records original paths for comparison. Edit the active destination and keep device selections and hardware bindings in the installation inventory.

## Check a target

Run `node tools/cli/device.cli.mjs platforms` to check current support. The [registry](../../../tools/device/registry.mjs) distinguishes planned platforms from supported ones. Native build availability is a separate check. The macOS build workspace is private.

Follow the [inspection examples](../../../__platforms/README.md#inspect-a-selection) to resolve a device ID and review the selected features before building. For a named stock printer use `inspect` with `--adapters FILE --source thermal_printers`. For a board use the matching inventory source and verify the board and variant. Keep generated artifacts outside Git. Station authorizes operations separately from the software selection.
