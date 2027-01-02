# Remote control of our screens

`dscli device` tests, loads, watches and moves a real screen from a terminal, with nobody standing at it. It is how a
change is checked where it runs: after a deploy, look at the page on the device before calling it done.

It works on devices that run one of our builds and are paired with the station. Every command goes through the station
with the `device-operator` key. See [the key](../devices/commands.md#the-key) and
[what an answer means](../devices/commands.md#what-an-answer-means). Commands that act need `--allow-write`.

## What works where

| | Linux terminal | Android screen | Browser on this computer |
|---|---|---|---|
| `page`, `touch`, `key`, `type`, `open`, `screenshot` | yes | yes | in a test file |
| `state`, `move`, `eval`, `measure` | yes | yes | no |
| `see`, `home`, `load` | yes | yes, with an app that has it | no |
| `notes` | yes, on the station's `midi` topic | yes, into the app | no |
| `screen`, `reboot` | no | yes | no |
| `watch`, `status` | yes | yes | no |
| `logs` | its services | its events at the station | no |

`dscli device status ID` lists what one device takes, under `commands`. `page`, `state`, `move` and `measure` are scripts
the station runs through a device's `eval`, so they change without a new package on it. A device with an older package or
app answers `unsupported`.

## Play notes

```sh
dscli device notes office-tv 96 --allow-write            # one key, C7
dscli device notes office-tv 60+64+67,72 --allow-write   # a chord, then a note
```

`60+64+67,72` is a chord, then a note: each is held 450 ms, and the next group begins 600 ms after the last one began. In a
test file, `screen(id).notes([{ note, at?, ms?, velocity? }])` plays the same way.

A device's notes travel one of two ways. The station is asked first.

| Device | Takes `notes` in `commands` | The notes go |
|---|---|---|
| Android screen | yes | To the app, which plays them as if from the piano. Refused with `in_use` like `touch` |
| Linux terminal (`type: linux-pc`), such as the office | no | As messages on the station's `midi` topic |
| Any other device | no | Nowhere: `unsupported` |

A Linux terminal has no piano of its own. Its keyboard is read by the MIDI recorder, which sends each key to the station as
`{ source: 'piano', topic: 'midi', type: 'note', timestamp, data: { event: 'note_on' | 'note_off', note, velocity } }`, and the
page reads it from the topic. `notes` sends those same messages over a WebSocket to the station, with the `device-operator`
key, a press at each note's `at` and a release `ms` later. `velocity` is 90 unless given, and 0 for a release.

- `--allow-write` is needed, as for every command that acts.
- The `midi` topic belongs to the whole house, not to one device. Every screen that listens to it hears the notes, and the
  device id only chooses the way they are sent. Send to the device whose keyboard you mean.
- Nothing checks that the screen is in use first, and nothing is heard back: the answer says how many messages were sent.
- The key is sent only over https or to this computer, as for every other command.

## Look at a page on the real screen

```sh
dscli device see gym fitness:workout --out workout.jpg --allow-write
dscli device see gym /fitness/home --press "Bank" --wait .bank-door --out bank.jpg --allow-write
dscli device see gym /fitness/home/session-example --answers joined.json --out joined.jpg --allow-write
```

`see` opens the page, waits until it is ready and still, takes a picture of the whole display, and puts the screen back.
The answer also holds the page's words, and what it tried to save.

This is a **rehearsal**, which the device itself keeps:

- It is muted.
- HTTP requests that could change something (all but GET, HEAD and OPTIONS) are stopped and listed under `stopped`. A
  page that asks for data with a POST will miss it. A GET that has an effect is not stopped.
- Messages the page sends over a WebSocket are stopped too, and listed as `LIVE` with their topic. Only what it needs to
  receive gets through: subscribing and keep-alive. A kind that is not known is stopped.
- It ends at once when somebody touches the screen or presses a key, and they get the real page.
- It ends after three minutes without a command, so a lost connection leaves nothing behind.
- It is refused with `in_use` while somebody is using the screen.

`--keep` leaves it up for more commands. `dscli device home ID --allow-write` ends it.

On an Android screen:

- What the page asks of the app is stopped too, unless it only reads. Those are listed as `APP` with their name.
- It is refused for five minutes after a touch, a key or a played note.
- It wakes nothing: a dark screen refuses, and so does one with a game or another app in front.
- Over the app's own home screen the page opens, and closes again at the end.
- It needs a browser engine that can run a script before the page's own. Without one it refuses and leaves the page alone.

The [routes](../android/kiosk.md#a-rehearsal) have the exact words.

### Any state, without making it happen

`--answers FILE` gives made-up answers in the place of the station's:

```json
{ "/api/v1/fitness/sessions/example": { "session": { "sessionId": "example" } } }
```

A path with its query is matched first, then the path alone. Everything not named comes from the station. Use made-up
people in a file that is kept in the repository.

### Views

A view is a name for an address that changes or is hard to remember. They are in
[`_deviceLook.mjs`](../../../tools/cli/_deviceLook.mjs); add one there.

| View | Shows |
|---|---|
| `fitness:home` | The Fitness home screen |
| `fitness:people` | The people screen |
| `fitness:workout` | The details of the newest workout |
| `fitness:joined-workout` | The newest workout that was joined from parts |

A terminal shows only addresses at or below its start page.

## Read and move state machines

```sh
dscli device state gym                                   # every machine on the page, and the moves each takes
dscli device state gym governance
dscli device move gym governance challenge --value '{"type":"cycle","selectionId":"example"}' --allow-write
dscli device eval gym 'document.title' --allow-write     # anything else
```

Reading never disturbs anyone. A move is refused while the screen is in use. Moves are real: open the page with
`see --keep` first, so that what follows from one is not saved.

| Machine | Holds | Moves |
|---|---|---|
| `governance` | Phase, lock, challenge, who is in which zone | `challenge`, `abandon`, `reset` |
| `session` | How much the running workout holds | none |

A page names its machines with `exposeMachines` from
[`operatorMachines.js`](../../../frontend/src/lib/operatorMachines.js):

```js
exposeMachines({ timer: { read: () => ({ left }), actions: { skip: () => skip() } } });
```

`read` answers plain data. Each move takes one value. No button, address or setting reaches them: only the operator's
channel runs code in a page.

## Automated tests

`dscli device test FILE --allow-write` runs a test file on real devices and exits 1 when a step fails. What fails leaves a
picture of every screen. See [testing on the real devices](../devices/commands.md#testing-on-the-real-devices).

In a test, `screen(id).command(action, params)` gives any command on this page that the station knows, such as:

```js
export const devices = settings => [settings.gym];
export default async ({ screen, step, after, settings }) => {
  const gym = screen(settings.gym);
  after(() => gym.command('home'));
  await step('the home screen opens', () => gym.command('open', { path: '/fitness/home', rehearse: true }));
  await step('it lists workouts', () => gym.shows('.session-row'));
};
```

## Load testing

```sh
dscli device measure gym --for 10
dscli device load gym fitness:home,fitness:workout --times 20 --for 3 --allow-write
```

`measure` counts frames on the page in front: frames a second, slow frames (over 50 ms), the longest one, the number of
elements and the memory in use. It disturbs nobody, so it also works during a workout. A dark screen draws nothing, so it
fails there and says so.

`load` opens the pages in turn, as rehearsals, up to 200 times over. It prints each opening, and answers with the slowest
one, the lowest frame rate, and how much memory each page gained from its first opening to its last. It exits 1 at the
first page that does not open. It loads the screen; the station gets one screen's worth of requests.

## Monitoring

```sh
dscli device status gym
dscli device watch gym --minutes 30
dscli device logs gym --lines 50
```

`watch` asks every ten seconds and prints each change in the connection, build, start time, page and health. It exits 1
when the device had a problem or was out of touch at any time, so it can follow a deploy in a script.

## Limits

- Installing a package on a Linux terminal is not a command here. See
  [Linux devices](../../../__platforms/linux/README.md#install).
- A terminal takes one command at a time.
- The picture is the display's. It does not show whether a television is switched on.

## Checks after each deploy

The station looks at the screens by itself (`ScreenChecks`). It does so on each device with this in `devices.yml`:

```yaml
    screen_checks: fitness   # the list of pages, from screenCheckPages.mjs
```

- It reloads the screen, then opens each page as a rehearsal: real pages, and some with made-up data and people.
- A page is broken when it did not open, has an uncaught error, lacks what it should show, is empty or wider than the
  screen, or has text that is cut off or lies over other text. It fails when that is so twice, five minutes apart.
  This finds broken pages, not ugly ones.
- A screen that is in use is left alone and asked again every five minutes. Whoever touches it halfway gets it back. A
  newer deploy replaces checks that wait.
- A failure sends one notification to the head of the household, between 7:00 and 22:00. So does a screen that could not
  be checked for 12 hours. Nothing is rolled back.
- `dscli device checks ID` lists the results, and `dscli device checks ID PAGE --out FILE` saves a picture. The last 20
  deploys are kept in the household's `hardware/screen-checks`.

It runs in the production container only.
