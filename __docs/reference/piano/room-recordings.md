# Room recordings

A long sound recording of the room, for a concert or a recital, made by the piano tablet's own
microphone. It is separate from voice memos (short, transcribed) and from Studio takes (the
notes played, not sound). Nothing is transcribed and nothing leaves the station.

## Use

1. Hold the sound button at the top right to open Piano maintenance, and press **Record the room**.
   An admin allows it with the admin code or on their own phone
   ([parent unlocks](../state-gates/parent-unlocks.md)). Someone other than the guest must be
   chosen as the player. Once allowed, recordings can be started until the unlock ends: five
   minutes unused, an hour at most.
   The button shows how long it has run and a level bar shows that sound is arriving.
2. Close the settings. The piano icon at the top left has a pulsing red outline while it
   records. In full screen the full-screen button has it.
3. Press **Stop recording** in the same place. Anyone can stop it.

It keeps going with the screen off, the page reloaded or another app in front. It stops by itself
after six hours, when the tablet has under 500 MB free, or when the microphone is lost and five
tries do not bring it back. The settings then say which. It does not start with under 1 GB free.

Finished recordings are in **Studio, Recordings**, under *The room*. Anyone at the piano can play
and name one. Deleting one takes an admin who is signed in, so the tablet itself never offers it:
open the piano page on your own device.

An hour is about 70 MB.

## How it works

| Part | Where |
|---|---|
| Recorder | [`__capabilities/audio-recorder`](../../../__capabilities/audio-recorder), the app's `audio-recorder` capability |
| Page | `roomRecorder.js`, `RoomRecorderControl.jsx`, `RoomRecordings.jsx` in the piano module |
| Server | `RoomRecordings.mjs`, `FsRoomRecordingStore.mjs`, `api/roomRecordings.mjs` |

**On the tablet.** Plain microphone, no echo or noise processing, 48 kHz mono AAC at 160 kbit/s. A
USB microphone is used if one is plugged in, else the built-in one, never a Bluetooth one. The
sound is one unbroken stream cut into one-minute files. The file being written reaches the disk
every three seconds, so a crash or a flat battery costs about that much. If the app restarts
within five minutes (a crash, an update) the same recording goes on; the gap is not marked.

**Sending.** Each file goes to the station when it is whole, with its SHA-256, and is deleted from
the tablet only when the station answers that it is stored. With no network they wait on the
tablet for as long as it takes.

**At the station.** Files wait under `recordings/piano-room/incoming/<id>/` in the media folder.
When the tablet says it is finished and every file is there, they are joined with `ffmpeg` without
re-encoding, the length is checked, and only then are they deleted. The result is `<id>.m4a` with
its details in `<id>.yml`. A join that fails keeps its files and is tried again when the server
starts.

## Routes

Under `/api/v1/piano/room-recordings`:

| Route | Who |
|---|---|
| `GET /`, `GET /:id/audio` | A piano screen, a signed-in person with the grant |
| `POST /:id/pieces/:number`, `POST /:id/finish` | The tablet's app |
| `PATCH /:id` `{title}` | A piano screen, a signed-in person with the grant |
| `DELETE /:id` | A signed-in admin (`piano.recordings.delete`) |

On the tablet's control port: `GET /recorder`, `POST /recorder/start`, `POST /recorder/stop`. The
page uses `window.dayside.piano.recorder('status' | 'start' | 'stop')`.

## When something is wrong

- **"This lock is not on" after the admin code:** the household has its own
  `state-gates/config.yml` without the recorder. Copy `parent-unlock.recorder`,
  `parent.recorder-unlocked` and `piano.parent-recorder` from the installed policy and raise
  `policy_revision`.
- **No button in the settings:** the tablet's app has no `audio-recorder`. Add it to the device
  file's capabilities and install.
- **Log lines** from the app: `recorder.started`, `recorder.ended` (with `reason` and `loudest`; a
  `loudest` near 0 means the microphone heard nothing), `recorder.send-failed`, `recorder.sent`.
  From the server: `piano.room-recording.received`, `.made`, `.make-failed`, `.pieces-missing`.
- **Stuck at "still being sent":** `GET /recorder` on the tablet says how many files are `waiting`
  and the `sendError`.
