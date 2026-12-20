# NFC tags and readers

**Media names what to play. Person identifies who tapped. A trigger specifies what to do.** The reader supplies the context. A sticker for an album can follow the playback rules of any room. A sticker that always queues that album on a particular speaker is a trigger.

This page describes the agreed phone and web admin experience and the existing reader rules. The three-tab managers, person editor and usage history are planned. Phone builds and servers can differ in their support for editing triggers.

## What happens on a scan

| Assignment | Ordinary scan on the admin phone | Scan at a home reader | Scan inside NFC tags |
| --- | --- | --- | --- |
| Media | Show artwork, title and artist or author when available. **Play** lets the user choose a destination. | Apply the reader’s playback action and target, subject to tag overrides. | Inspect the assignment. |
| Person | Show the person and the actions available at each configured reader. | Use that reader’s action for the person. | Inspect the assignment. |
| Trigger | Run the action once if allowed. Show its result or any required unlock or biometric prompt. Keep the editor closed. | Follow the binding, conditions and reader overrides. | Inspect the assignment without running it. |
| Unassigned | Offer **Assign media** first, then **Assign person** and **Assign trigger**. | Follow the existing unknown-tag discovery and notification rules. | Offer the same assignment choices. |

These phone rules apply to an eligible admin phone. Ordinary phones retain their configured reader permissions. The owner of the phone is the actor for a phone tap. A person card neither signs the user in nor changes that actor.

### Examples

- **Media** — Scan a book on the phone to see its cover. Tap Play to start it deliberately. Scan it at a reader configured for Play next to add it to that room’s queue.
- **Person** — The same learner card can print an agenda in the study and start a reading session in the living room. A phone scan previews the person. A reader without a configured learner action cannot borrow another room’s behavior.
- **Trigger** — A movie-night sticker activates its scene on a normal phone scan. To change or clear it without activating the scene, open the manager first.

## Mobile NFC tag manager

The planned entry point is **Devices → NFC tags**. Media opens first. The three tabs, in order, are **Media**, **Person**, and **Triggers**.

| Tab | Row and detail | Deliberate action |
| --- | --- | --- |
| Media | Cover, title, available artist or author, and playback destination | **Play** with destination picker and shuffle |
| Person | Profile photo or fallback icon, display name, and reader-specific behaviors | **View profile** |
| Triggers | Action icon, description, destination or affected entity, and any applicable requirement | **Run action** after confirmation and the usual checks |

Select a row without the physical tag, or scan while the manager is open to inspect a tag from any tab. An inspection cannot execute the tag, even on retry, denial or loss of connectivity. Leaving the manager restores ordinary scanning. A shared **Unassigned** sheet keeps discovered tags available without a fourth tab.

Each detail shows the tag’s last four characters and its history. **Change assignment** lets the user choose another item or type. Confirm a type switch with the old and new meanings. **Remove assignment** asks for confirmation and returns the tag to Unassigned. Neither operation runs the old or new action. Cancelling leaves the assignment intact.

- **Assign media** searches Plex books and albums. Results distinguish duplicate titles by their supporting text and content ID.
- **Assign person** picks a current household member. Reader behavior comes from the configured learner actions.
- **Assign trigger** offers Play now, Play next, Add to queue, Open page, Clear screen, Scene, Home Assistant service and Script. A fixed playback trigger includes both content and a destination. Hand-authored bindings the editor cannot preserve stay read-only.

## Web admin NFC tag manager

In the planned web app, open **Admin → Household → NFC tags** at `/admin/household/nfc`. The Devices page also links here. This manager shares the phone’s **Media**, **Person**, and **Triggers** tabs, Unassigned list, assignment editors and recent-use history. A change on either device appears in the other manager on refresh.

Search by title, person, action, reader or tag ID. Select a row to inspect its assignment and history, change its type or clear it with confirmation. To assign a new tag without a browser NFC reader, choose it from Unassigned after a scan or enter its full UID and verify the lookup before saving. A partial ID can filter rows but cannot identify a tag for a write.

The web manager uses the signed-in household administrator’s permissions. It never simulates a phone tap or runs a trigger. If another administrator changes the tag during an edit, show the current assignment and ask the user to review it again before saving.

## History and recent use

Every tab lists each physical tag once, **most recently used first**. Show relative time and the last reader on the row. Open History for local dates, times, reader, assignment type at the time and outcome, newest first. History follows the physical tag when its assignment changes.

These proposed rules determine what counts as use.

- An ordinary phone preview or successful home-reader or trigger use moves the tag up. A trigger handled by both phone ingress and dispatch counts once.
- Browsing, inspecting, editing, removing, cancelling, dry runs, duplicate deliveries and biometric retries do not promote a tag. Show authorized failures in history without changing its last successful use.
- Keep the latest 20 events per tag and retain the last successful timestamp independently. Sort ties by title, then canonical UID. Never-used tags follow used tags.
- Existing discovery records show that a tag was seen. They do not prove that it played, ran or identified a person successfully. Show “No recorded use” until a qualifying event is available.

## Existing data and compatibility

Paths below are relative to the household data directory. The phone reads a tag UID. Assignments live on the server. Changing an assignment does not rewrite the physical tag.

| Path | Role |
| --- | --- |
| `triggers/sources.yml` | Reader locations, defaults, destinations and `learner_action` |
| `triggers/bindings/nfc/books.yml` | Media references, commonly `plex` |
| `triggers/bindings/nfc/cards.yml` | Personal cards using `school_learner` |
| `triggers/bindings/nfc/stickers.yml` | Action bindings, conditions and phone responses |
| `triggers/bindings/nfc/unsorted.yml` | Unassigned tag records |
| `triggers/nfc.observed.yml` | Discovery counts and first/last sightings |

**Compatibility warning.** Older phone admin APIs can show an existing learner card as unmapped. Adding a media key can leave the learner field intact, and the reader resolves that field first. Avoid reassigning a person card in a media-only editor. The manager must replace incompatible fields together and verify the new assignment after reloading.

Keep the server’s device eligibility, read, map, remove and tap permissions, lock rules and biometric checks in effect. Management reads must never fall back to execution. A failed read should report the failure and offer Retry.

## OTP cards

A Person tag selects a profile for a reader. A physical OTP card is a separate [authentication credential](../state-gates/otp-credentials.md) that can belong to a user or a household role, just like a 1Password authenticator. Scanning a card does not register a credential or approve an action. On Android open **Devices → Other → Program an OTP card** for a foreground support check. The [Protectimus Slim MINI](https://www.protectimus.com/token/slim/) is reprogrammable, but Dayside has no verified protocol for identifying or writing it. The scan leaves the card unchanged and requests no seed.

To add a model, implement `CardProgrammer` in the Android nfc-tap payload using a verified vendor protocol. Require positive model identification and a single live connection through the acknowledged write. Abort on loss or substitution. Test with a simulated session before enabling hardware support. The user chooses an owner, confirms key replacement with biometrics and enters the displayed six digits to activate. If confirmation is uncertain, verify the credential before enrolling again.

## Related references

- [Phone NFC dispatch and lock behavior](../android/phone.md#stickers-nfc-tap)
- [Trigger schema and reader overrides](../trigger/schema.md)
- [Personal cards and agendas](../school/README.md#nfc-personal-cards--tap-to-agenda)
- [Reading sessions](../school/reading-sessions.md)
