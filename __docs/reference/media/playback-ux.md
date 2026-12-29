# Playback control conformance

Register the place where a person controls an active session, including remotes.
Location describes the target. Profile describes the reachability expected of the UI.
A remote can be full size and a local player can be compact.

- [Surface register](../../../__capabilities/playback/ux.surfaces.yml) lists each presentation, profile, potential targets and implementation path.
- [Contract](../../../__capabilities/playback/ux.contract.yml) assigns the obligation by profile. Review product changes here alongside the [policy tests](../../../__capabilities/playback/ux.contract.test.mjs).
- [Conditions](../../../__capabilities/playback/ux.contract.mjs) use session facts and target support. The web UI consumes the single-item predicate through playback's browser contracts entry point. The test harness reads YAML and checks the actual actions independently.

## App-specific rules

Start with the standard obligations below. A registered surface can name a policy
with a reason and explicit exceptions for individual controls. A specialized profile
alone changes only where a control can be reached. New controls inherit the defaults.

| Rule | Meaning | Example |
| --- | --- | --- |
| `via` | Verify the action through the app's own UI. | Fitness seeks through its thumbnail timeline. A second scrubber would duplicate it. |
| `optional` | The standard UI check does not require the action. Existing app behavior stays available. | Fitness owns workout pacing, study loops and exercise order. |
| `permission` | Require the action only with explicit permission and applicable target support. | Piano speed needs learner and course approval and a non-sequential lesson. |

A UI exception grants no authority to send commands. The session owner enforces
restrictions at runtime. Piano publishes a rate lock when speed is denied and
rejects remote speed changes. Sequential lessons also reject remote forward seeks
past the furthest watched point and requests to skip ahead to the next item.

School uses chapter controls and checkpoint gates. Reading, workout music, dance
and singalong keep their activity-specific controls. Piano albums retain track
selection without requiring album edits. Review these choices per surface in the
contract when an activity changes.

## Single-item repeat

A person with one repeatable item can loop it and turn looping off. This includes
a single item dispatched with no queue rows. A paused item remains controllable.
Live items and targets that lock or lack repeat are outside this obligation.
Multiple items need their own rule. Repeating a queue or a selected passage
does not establish that the person can loop the current item.

Full and standard controls offer the action directly or in a menu. The other
profiles may open another view of the same session. A test must follow that route,
operate the control, check its state and verify the target. A link alone proves
only navigation.

## Conditional controls

| Situation | Required action |
| --- | --- |
| Seekable non-live item | Seek through the applicable transport |
| Adjustable non-live video or spoken audio, including podcasts and audiobooks | Change playback speed while playing or paused |
| Music or rate lock | Omit Speed. Feed retains the listener’s spoken speed and uses normal speed for music when allowed. |
| Two or more queue items, including music | Choose another item when navigation is supported |
| Same queue with editing supported and unlocked | Reorder, remove and clear |
| Queue editing locked | Keep supported navigation available and omit edits |

Use the published media kind first. When absent, use track type, artist or album metadata. Generic audio alone does not establish music. A single item can repeat without needing a queue editor. Adding new content from a picker is a separate action.

The Media and embedded remote tests operate the settings and queue menus on separate local and remote controllers. The Feed local test switches from podcast to music to audiobook and removes a queued track.

## Audit coverage

| Surface | Evidence | Limit |
| --- | --- | --- |
| Media Now Playing, mini player, screen Remote | [Rendered tests](../../../__app_modules/media/media-library/browser/shell/playbackUx.test.jsx) exercise both queue shapes, playing and paused, live and locked. They verify the other controller receives no command. | In-memory session controllers. Browser and speaker targets need separate fixtures. |
| Feed embedded screen remote | Same suite mounts the remote after target selection. | Does not exercise transfer. |
| Feed sheet, mini player and active detail | [Rendered tests](../../../__app_modules/media/feed/browser/players/playbackUx.test.jsx) use a local session controller, including opening the sheet from the mini player. | No decoder or natural-end simulation. |
| Fitness workout | [Thumbnail tests](../../../__app_modules/wellness/fitness/browser/player/footer/playbackUx.test.jsx) check segment selection, zoom and disabled input. | Footer component with a player spy. |
| Piano | Lesson policy, remote command rejection and [album track selection](../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Music/playbackUx.test.jsx). | Simulated player and session tests. |
| School | Material audio and video tests exercise seeking and chapter restrictions. Lesson tests cover checkpoints. | No device playback. |
| Android Now Playing, local and remote | JVM suites cover the menu model, media kinds, speed, queue commands and screen locks. | Separate native tests. No device taps or end-to-end remote verification. |
| Other registered surfaces | Source inventory and policy evaluation only. | No conformance verdict. |

Run the contract and rendered tests from the repository root.

```sh
npm run test:file -- __capabilities/playback/ux.contract.test.mjs playbackUx.test.jsx PianoVideoPlayer.policy.test.jsx Player.remoteRate.test.jsx SchoolMaterialPlayer.test.jsx
```

## Extending coverage

1. Add a surface entry for each distinct presentation. Reuse its profile across targets unless the interaction itself changes. Keep device locks and content type out of the profile name.
2. Add independent expected outcomes for new conditions. Add a rendered case in the owning app for each supported route. Test negative cases with an active session so a missing view cannot pass.
3. On a device, play the 35-second fixture to completion with repeat on and off. Verify the same item restarts only when requested. With a remote, leave another local item running and verify it is unaffected.

The registry checks known source paths. It cannot discover an unregistered UI automatically.
Remaining checks include Piano album repeat, Fitness holds and hardware routes.
Group controls, admin clip editing, authored music timelines and OS-managed media buttons
need explicit scope decisions before applying a single-session rule.
