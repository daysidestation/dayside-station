# Names for station equipment

A station reports the equipment attached to it, such as a USB receiver or a television. The household can give each
piece a name. A device with a serial number of its own keeps its name in any port of any station. A new name shows on
the station within ten seconds.

Name it in Admin, Devices, **Station equipment**. What has no name comes first. **Remove name** brings the label back.

## The key

| Equipment | Key |
| --- | --- |
| USB | `usb:<vendor>:<product>`, then `:` and the first 12 hex digits of the serial number's SHA-256 when it has one |
| Television or monitor | `display:<maker>-<product>` such as `display:ABC-0001`, from what the display reports. Then `:` and the same kind of hash of its serial number, written as a decimal number, when it has one. `display:<connector>` when it reports nothing |
| USB hub | As USB. The two halves of a USB 3 hub have one key |

| `keyBasis` | What the key says |
| --- | --- |
| `id` | This very piece, by a hash of its serial number |
| `model` | The model only. It reports no serial number |
| `place` | Where it is: two alike are connected, or a display reports nothing |

Two connected devices with the same key, even with the same serial number, each get `@<port chain>` at the end (a
display `@<card>-<connector>`), `keyShared: true` and the basis `place`. Neither can be told from the other, so their
names then belong to the ports. When one of the two
is unplugged, the other goes back to the key without `@`, and the names of the ports return with the second device.

The server drops a key in any other form, so a raw serial number is neither kept nor shown. Equipment without a key
keeps its label and cannot be named: on an older station package, that is a hub or everything.

## Which name is shown

The household's name, then the label in the station's build, then the reported model, then "New device". Another device
in the same port has another key, so it never shows the missing one's name.

## What a name belongs to

The key shows what it stands on, which is `keyBasis`. The server works it out from the key and decides from it where a
name is saved and read, so a station that sends no `keyBasis` is treated the same.

| `keyBasis` | The name belongs to | Where it is saved |
| --- | --- | --- |
| `id` | The device, on any station | `names` |
| `model` | Any device of this model on this station, because it has no serial number of its own | `hosts`, under the station |
| `place` | The port or connector of this station | `hosts`, under the station |

The page says what a name belongs to while you name a `model` or `place` row.

Admin lists an `id` device once: on the station that has it now, else on the one that last had it. A named one that no
station reports is under **Not seen on any station**, where it can be renamed or lose its name.

## The file

`hardware/hardware-names.yml` in the household folder ([example](../../configuration/hardware-names.example.yml)). A
name has up to 64 characters. `icon` and `note` are optional, are edited in the file only, and stay when Admin changes
the name. Comments in the file are lost when Admin saves. An entry on the wrong side, such as an `id` key under a
station, is not used.

Without the file, or with a damaged one, stations show the labels and the server logs `hardware.names.unreadable` once.
Admin refuses to save over a damaged file.

## Where names are used

| Reader | What it gets |
| --- | --- |
| `GET /api/v1/device/station/hardware` | Slots and topology rows with the name in `label`, `named: true`, and `icon` and `note` when set |
| `GET /api/v1/admin/household/hardware-names` | Each station's equipment: `name`, `label` without the name, `keyBasis`, kind, place, and whether it is connected. `host` is null for what no station reports |
| `PUT /api/v1/admin/household/hardware-names` | Takes `{ host, key, name }`, with the `host` as listed, and answers with the same list. An empty name removes it |
| `GET /api/v1/fleet/hardware` | `name`, for every item in a device's [hardware manifest](registry.md#the-hardware-manifest) |
| `dscli device equipment ID` | One station's equipment |

The two Admin operations need a signed-in administrator. `connected` is null when the station is not in touch.

[HardwareNames](../../../__backend/src/3_applications/devices/services/HardwareNames.mjs) holds the rules and
[YamlHardwareNamesStore](../../../__backend/src/1_adapters/persistence/yaml/YamlHardwareNamesStore.mjs) reads and
writes the file.
