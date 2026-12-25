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
| Piano | Notes on the `midi` topic, and in the demo's pages a MIDI input the browser offers. The page also sounds them, with the piano app's own voice |
| Receipt printer, paper printer | The app prints to School's stand-in printers, which keep what came out and refuse when they are offline or out of paper |
| Answer card reader | The reader's `sheet` message, with the marks a pencil would leave on the card that was printed |
| TV | The station's own remote control, sent to the screen that is open in a browser |
| Camera, doorbell | What the camera sees, kept in the server's memory in place of Home Assistant, and the `doorbell` message a rung bell gives. The drawn picture shows the same person, cat or car, and whoever rang for 20 seconds |

## The parts

| Part | Where |
|---|---|
| What is running, faults, sequences, scenes | `__backend/src/3_applications/virtual-hardware/VirtualHardware.mjs` |
| The kinds of device | `__backend/src/3_applications/virtual-hardware/kinds/` |
| The messages, as the real boards write them | `__backend/src/1_adapters/virtual-hardware/` |
| The gate and the wiring | `__backend/src/5_composition/virtualHardware.mjs` |
| The page, the drawer, the browser's piano and its sound | `frontend/src/modules/Admin/VirtualDevices/` |
| The scenes on the Director's page | `frontend/src/modules/Admin/Director/Scenes.jsx` |

Devices come from the household's own settings: fitness equipment and straps, scanners, card readers, profiles, scales, the piano. There is no second list. Only what no real setting holds is in `household/hardware/virtual-devices.yml`: labels to scan, tunes, sequences and scenes.

School's printers and card reader are the objects its own virtual console uses. That console, at Admin > School > Virtual console, stays for a household that sets `virtualDevices: true` in `school.yml`. In the demo its page leads here, so there is one set of controls.

## Safety

- The layer is built only when the data folder has the demo's marker, the test the [Director](../../configuration/demo/README.md#do-it-again) uses.
- It refuses to start, and asks again before every action, if the household's settings point a broker, Home Assistant or a device at an address outside the server itself.
- Home Assistant is refused at any address, also on the same machine: what the gym does in an emergency goes through it.
- It opens no connection. Its MQTT broker is an object in the server's memory.
- A recording take reads its own private socket, and nothing here writes to it.

## Sharing

One device does one held thing at a time, and the newest request wins. Whatever is held or broken ends after 15 minutes. A sequence lets go of its devices when it ends or is stopped.

A scene waits up to an hour for its next cue. When somebody else takes one of its devices, the scene gives up that device and goes on.

## Adding a sequence, a tune or a label

Edit `household/hardware/virtual-devices.yml`; the demo's [example](../../configuration/demo/data/household/hardware/virtual-devices.example.yml) explains each part. A sequence that names a device or an action the house does not have is left out, and the server log says so.

## Scenes

A scene puts the demo at one of the Director's moments, opens a page for everybody in it, and then plays device steps when somebody presses the button of the next cue. It is at **Admin > Demo > Director**, and its next cue is also in the Devices drawer, so it can be played from beside any app.

- **Ready** means that the demo is at the scene's moment, that the scene was not played since, and that the station listens to every device in it. A TV is listened to only while its page is open.
- **Again from the top** starts the moment again, with the Director's own question first. Nothing of the last take is left.
- **A cue is given once.** Two people who press the same button give it one time.
- **Not yet** is the answer when a step has nothing to work with, such as a worksheet that was not printed.
- A scene cannot be set while a [film take](../../configuration/demo/README.md#do-it-again) is open. A take accepts only its own collector's signals, so what a scene's devices do is in the apps and not in the take's picture.

Scenes are written under `scenes` in the same file as the sequences. The comment above them there explains each part. One with a missing device, page or cue is left out, and the server log says so.

## Adding a kind

Add it to a file in `kinds/`, with its devices, actions and faults, and give its message to the gateway. The page draws its controls from the action's values. Follow the message through the app's own handler in a test in `tests/isolated/virtual-hardware/`.

## What is left out

- **The past of a camera, and its light and siren.** They are Home Assistant's, which the demo does not have. The pictures are drawings.
- **A filmed lesson on the TV.** The demo's School has no lesson that is a film, so finishing one on the TV marks nothing there.
- **Playing a scene into a film take.** The take's collector sends its own signals and does not know the scenes.

An unknown finger touched three times in half a minute begins the gym's emergency countdown. It cannot lock the demo: a lock needs Home Assistant, which is refused, and the message closes by itself after a few seconds.
