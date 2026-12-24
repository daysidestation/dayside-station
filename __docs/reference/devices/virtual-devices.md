# Virtual devices

In the demo household a person with only a browser can make the house's devices do something. The controls are at **Admin > Demo > Virtual devices** and in the **Devices** drawer beside every app. An ordinary household has neither, nor the API behind them.

## How a signal travels

A virtual device enters where the real one does, so no app knows the difference.

| Device | Enters as |
|---|---|
| Heart rate straps, bikes, skipping rope | The sensor bridge's `fitness` message |
| Handlebar buttons, punching bag | MQTT messages, on a broker inside the server process |
| Step mat | The pressure mat relay's message |
| Barcode scanners, card reader | The scanner's and the reader's relay messages |
| Fingerprint reader | The fingerprint bridge's message |
| Kitchen scale | The kitchen relay's message |
| Piano | Notes on the `midi` topic, and in the demo's pages a MIDI input the browser offers |

## The parts

| Part | Where |
|---|---|
| What is running, faults, sequences | `__backend/src/3_applications/virtual-hardware/VirtualHardware.mjs` |
| The kinds of device | `__backend/src/3_applications/virtual-hardware/kinds/` |
| The messages, as the real boards write them | `__backend/src/1_adapters/virtual-hardware/` |
| The gate and the wiring | `__backend/src/5_composition/virtualHardware.mjs` |
| The page, the drawer, the browser's piano | `frontend/src/modules/Admin/VirtualDevices/` |

Devices come from the household's own settings: fitness equipment and straps, scanners, card readers, profiles, scales, the piano. There is no second list. Only what no real setting holds is in `household/hardware/virtual-devices.yml`: labels to scan, tunes and sequences.

## Safety

- The layer is built only when the data folder has the demo's marker, the test the [Director](../../configuration/demo/README.md#do-it-again) uses.
- It refuses to start, and asks again before every action, if the household's settings point a broker, Home Assistant or a device at an address outside the server itself.
- It opens no connection. Its MQTT broker is an object in the server's memory.
- A recording take reads its own private socket, and nothing here writes to it.

## Sharing

One device does one held thing at a time, and the newest request wins. Whatever is held or broken ends after 15 minutes. A sequence lets go of its devices when it ends or is stopped.

## Adding a sequence, a tune or a label

Edit `household/hardware/virtual-devices.yml`; the demo's [example](../../configuration/demo/data/household/hardware/virtual-devices.example.yml) explains each part. A sequence that names a device or an action the house does not have is left out, and the server log says so.

## Adding a kind

Add it to a file in `kinds/`, with its devices, actions and faults, and give its message to the gateway. The page draws its controls from the action's values. Follow the message through the app's own handler in a test in `tests/isolated/virtual-hardware/`.

## What is left out

- **Printers, answer sheets and TV playback finishing.** School has its own stand-ins for these, behind `virtualDevices: true` in `school.yml`.
- **Cameras.** Motion and doorbells are read from Home Assistant, which the demo does not have.
- **An unknown finger.** Three in half a minute lock the gym down, for every visitor.
