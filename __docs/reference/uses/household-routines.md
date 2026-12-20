# Controlling a household without carrying a control panel

## Show them something without taking over the TV

Someone says, “You have to see this.” Usually the next question is whether the current show will be easy to get back to. A person can note the timestamp, cast a clip, reopen the show and rebuild the queue. Often the clip simply stays on the phone.

[Show briefly](../media/media-app.md) can pause the current program, display a temporary selection with its origin, then restore the original position, queue and play state. A camera routine defaults to a short visit too. A newer playback choice takes precedence over restoration.

**Show it** — Start with a recognizable scene and two items queued. Send a short clip and let it end. Show the very next line and the original queue. Repeat with the underlying show paused. It should stay paused.

| Experience | What someone would otherwise do | What Dayside Station coordinates | Show the payoff |
| --- | --- | --- | --- |
| [Move a show between rooms](../../../__app_modules/media/media/browser/cast/movePlayback.js) | Stop one screen and hope the second is ready, or leave both going. | A supported move waits for evidence the destination took over and checks the original session again before stopping it. | Try an unavailable destination with test media. Keep the first screen in frame. |
| [Use the phone as the room's remote](../devices/README.md) | Guess which app owns playback and walk over to see whether a command worked. | The screen reports its session. Media and Android controls can show what is actually playing on the chosen device. | Switch rooms in the remote and compare the current items. |
| [Send a link from the app where you found it](../core/share.md) | Copy a URL, find an app that can open it and pick a display again. | Android sharing hands supported media links to the household intake and routes them to a screen. | Send a supported link straight from the share sheet. |
| [Pin a favorite to the phone](../android/phone.md) | Repeat the same browse and launch steps for a frequent choice. | Media actions can become Android home shortcuts. | Pin one selection, close the browser and relaunch from Home. |
| [Use one album sticker in two rooms](../nfc/README.md) | Program a separate button or automation per room. | A media tag identifies the album. The reader supplies the local target and action unless overridden. | Tap the same tag at two configured readers. A fixed trigger can instead name one destination. |
| [Send the next task where it belongs](../donow/README.md) | Explain where to go, open the right app and check whether it started. | A common launch service routes supported tasks to TVs, kiosks, the Portal, printers or the headset hub and distinguishes approval, denial, failure and dispatch. | Send a paper task and a screen task. Compare the feedback the learner gets. |
| [Call into the living room](../call/README.md) | Get someone to find a phone, open a call and return the TV to its previous use. | Home Line coordinates a one-to-one local video call, TV wake and safe restoration. | Use two consenting endpoints on the same LAN. End the call and show the screen returning. |
| [Give a house button a household decision](../integrations/home-assistant-bridge.md) | Duplicate school or access logic in home automations and keep both versions aligned. | An optional Home Assistant component can read selected eligibility states and exchange triggers. | Change eligibility in Dayside Station and observe the exposed sensor. The separate component is required. |
| [Answer a household message by voice](../../../__app_modules/household/concierge/server/application/usecases/AnswerCarReply.mjs) | Leave a message, switch to an assistant and reconstruct the question. | Android Auto replies can return to the household agent in the same thread, subject to the permissions assigned to the car. | Test while parked with a sample message. Confirm the spoken reply returns on the same phone. |
| [Reconstruct a journey](../../../__app_modules/household/auto/server/domain/services/) | Compare separate vehicle trips, recognize places and calculate mileage from fuel records. | Vehicle services group trip fragments into journeys, resolve named places and calculate fuel economy from available data. | Inspect one multi-leg journey alongside the underlying stops. |
| [Keep a dedicated kiosk ready](../android/kiosk.md) | Reopen a browser after another app takes over and restore the right home screen. | Device profiles combine a web surface with configurable power, launcher and home recovery behavior. | Leave a permitted app and return to the assigned kiosk. Verify each device's permissions first. |
| [Put a native app on the family menu](../content/android-app-launch.md) | Leave the kiosk, search the Android launcher and find the right app screen. | A menu entry can target a specific Android activity and offer a retry if launch fails. | Open an installed app from the TV menu and come back. |
| [File a mixed stack of paper](../../../_extensions/document-processor/src/) | Sort pages, turn them upright, split the scans and name each PDF. | A separate document processor uses page images to infer groups and orientation and prepare PDFs for archival. | Feed a synthetic batch with one rotated page. Check boundaries before trusting the output. |

[All experiences](README.md)
