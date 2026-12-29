# NFC tags and readers

**Media names what to play. Person identifies who tapped. A trigger specifies what to do.** The reader supplies the context. A sticker for an album can follow the playback rules of any room. A sticker that always queues that album on a particular speaker is a trigger.

The Android and web managers share assignments and usage history through the server. Older phone builds and servers can differ in their support for editing triggers.

## What happens on a scan

| Assignment | Ordinary scan on the admin phone | Scan at a home reader | Scan inside NFC tags |
| --- | --- | --- | --- |
| Media | Show artwork, title and artist or author when available. **Play** lets the user choose a destination. | Apply the reader’s playback action and target, subject to tag overrides. | Inspect the assignment. |
| Person | Show the person and the actions available at each configured reader. | Use that reader’s action for the person. | Inspect the assignment. |
| Trigger | Run the action once if allowed. Show its result or any required unlock or biometric prompt. Keep the editor closed. | Follow the binding, conditions and reader overrides. | Inspect the assignment without running it. |
| Unassigned | Offer **Media** first, then **Person** and **Action**. | Follow the existing unknown-tag discovery and notification rules. | Offer the same assignment choices. |

These phone rules apply to an eligible admin phone. Ordinary phones retain their configured reader permissions. The owner of the phone is the actor for a phone tap. A person card neither signs the user in nor changes that actor.

### Examples

- **Media** — Scan a book on the phone to see its cover. Tap Play to start it deliberately. Scan it at a reader configured for Play next to add it to that room’s queue.
- **Person** — The same learner card can print an agenda in the study and start a reading session in the living room. A phone scan previews the person. A reader without a configured learner action cannot borrow another room’s behavior.
- **Trigger** — A movie-night sticker activates its scene on a normal phone scan. To change or clear it without activating the scene, open the manager first.

## Mobile NFC tag manager

Open **Devices → NFC tags**. Media opens first. The three tabs, in order, are **Media**, **People**, and **Actions**. Media and people are two columns of tiles, picture at the start and words beside it; actions, which have no picture, are rows.

| Tab | Row and detail | Deliberate action |
| --- | --- | --- |
| Media | Cover, title, available artist or author, and playback destination | **Play** with destination picker and shuffle |
| People | Profile photo or fallback icon, display name, and what each reader does with it | None; the page says it all |
| Actions | Action icon, description, destination or affected entity, and any applicable requirement | **Run it now** after confirmation and the usual checks |

Select a row without the physical tag, or scan while the manager is open to inspect a tag from any tab. An inspection cannot execute the tag, even on retry, denial or loss of connectivity. Leaving the manager restores ordinary scanning. A shared **New tags** sheet keeps discovered tags available without a fourth tab.

Each detail shows the tag’s own name (its last four characters when it has none) and its taps by day, with a comment only on one that failed. **Change** opens one sheet: Media, Person, Action, and Clear this tag. Confirm a type switch with the old and new meanings. **Clear this tag** asks for confirmation and returns the tag to Unassigned. Neither operation runs the old or new action. Cancelling leaves the assignment intact.

- **Media** searches Plex books and albums. Results distinguish duplicate titles by their supporting text and content ID.
- **Person** picks a current household member from a two-column sheet of faces and names, with a check on the person who has the tag now. An id appears only when two people share a name. Reader behavior comes from the configured learner actions.
- **Action** offers Play now, Play next, Add to queue, Open page, Clear screen, Scene, Home Assistant service and Script. A fixed playback trigger includes both content and a destination. Hand-authored bindings the editor cannot preserve stay read-only.

## Assign a dinner-table sticker

On Android, open **Devices → NFC tags** before scanning. On the web, open **Admin → Household → NFC tags** and select the sticker. Edit its assignment and choose **Triggers → Ambience → Room → Level**. Choose a theme when offered, then review and confirm. Inspecting or saving a sticker leaves playback alone.

Silent displays art, Ambient adds music, and Active requests reviewed video. Automatic follows the room’s local calendar when tapped. A named theme pins that room program year-round. If a saved room, level or theme becomes unavailable, choose a replacement or remove the assignment. An ordinary tap starts ambience only when the TV reports off and playback is idle. Paused playback counts as occupied.

## Web admin NFC tag manager

In the web app, open **Admin → Household → NFC tags** at `/admin/household/nfc`. The Devices page also links here. This manager shares the phone’s **Media**, **Person**, and **Triggers** tabs, Unassigned list, assignment editors and recent-use history. A change on either device appears in the other manager on refresh.

Search by title, person, action, reader or tag ID. Select a row to inspect its assignment and history, change its type or clear it with confirmation. To assign a new tag without a browser NFC reader, choose it from Unassigned after a scan or enter its full UID and verify the lookup before saving. A partial ID can filter rows but cannot identify a tag for a write.

The web manager uses the signed-in household administrator’s permissions. It never simulates a phone tap or runs a trigger. If another administrator changes the tag during an edit, show the current assignment and ask the user to review it again before saving.

## History and recent use

Every tab lists each physical tag once, **most recently used first**. Show relative time and the last reader on the row. Open History for local dates, times, reader, assignment type at the time and outcome, newest first. History follows the physical tag when its assignment changes.

These rules decide what counts as use.

- An ordinary phone preview or successful home-reader or trigger use moves the tag up. A trigger handled by both phone ingress and dispatch counts once.
- Browsing, inspecting, editing, removing, cancelling, dry runs, duplicate deliveries and biometric retries do not promote a tag. Show authorized failures in history without changing its last successful use.
- Keep the latest 20 events per tag and retain the last successful timestamp independently. Sort ties by title, then canonical UID. Never-used tags follow used tags.
- Existing discovery records show that a tag was seen. They do not prove that it played, ran or identified a person successfully. Show “No recorded uses” until a qualifying event is available.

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
| `triggers/state/nfc-usage.yml` | Use history: the latest 20 events per tag |

**Compatibility warning.** Older phone admin APIs can show an existing learner card as unmapped. Adding a media key can leave the learner field intact, and the reader resolves that field first. Avoid reassigning a person card in a media-only editor. The manager must replace incompatible fields together and verify the new assignment after reloading.

Keep the server’s device eligibility, read, map, remove and tap permissions, lock rules and biometric checks in effect. Management reads must never fall back to execution. A failed read should report the failure and offer Retry.

## OTP cards

An OTP card has two independent uses. Its **six-digit display** proves access through a [server credential](../state-gates/otp-credentials.md). Its **NFC identifier** lets a phone recognize a card and open a menu. You can use the display without linking a phone. A Person tag just selects a profile for a reader.

### Scan and link a card on Android

1. Unlock the phone and open **Devices → Other → OTP cards**. Wait for **Ready to scan**.
2. Press the card’s button and hold it against the back of the phone. Dayside vibrates and opens the menu. If it misses, lift the card clear and try again.
3. For **Card detected**, check the offered credential before selecting **Link this card**. Give the shortcut a recognizable name and confirm with biometrics. **Name card** alone saves a label when no credential reference is available.
4. Scan again to see its saved name and previous scan. **Rename card** and **Remove shortcut** affect this phone only. Removing a shortcut leaves the credential active.

The older message “Not linked on this phone” means the phone has no shortcut for that NFC identifier. The card may already generate valid codes. A suggested credential comes from a locally supplied reference containing only a user ID and credential ID. The scan cannot prove which secret the card holds. Confirm a physical card by checking a displayed code against the server.

**Automatic menu** is optional and off by default. When enabled, Android can launch Dayside for NFC-A / ISO-DEP tags. Dayside only shows a menu for a known identifier while unlocked. Other smart cards can match the Android filter, so leave this off if you use another reader. Android’s background NDEF check can time out before delivery. The foreground scanner skips that check. It reads no OTP, writes nothing to the card and sends no identifier to the sticker API.

### Change who can use a card

Open **OTP cards → Card assignments**, or scan a linked card and choose **Manage assignments**. Select a verified credential using the short ID. Check its current assignment, choose one or more people (including children) or one configured role, and review the change. The administrator confirms with a strong biometric. Reload if the phone cannot confirm the result.

The phone owner approves the change. The server decides who can use the code. A shared card has one secret and one replay counter. For a privileged action with several people assigned, every assignee must qualify and the selected profile must be among them. Sharing with a child therefore prevents the card from approving a parent-only action. A role assignment grants its configured role to whoever holds that card. Keep role cards with trusted holders.

The [server configuration](../state-gates/otp-credentials.md#card-assignments) controls which phones may edit assignments. Naming a shortcut never changes a household assignment.

### Program a card

**Program a card** checks writer support. The [Protectimus Slim Mini](https://www.protectimus.com/blog/program-protectimus-slim-nfc/) currently requires an external writer. Use a fresh private Base32 seed, SHA-1, six digits and a 30-second interval. Verify a displayed code before activation. Reprogramming replaces the secret. For everyday sign-in, read the display directly. The writer app can be removed.

To add a model, implement `CardProgrammer` in the Android nfc-tap payload using a verified vendor protocol. Require positive model identification and a single live connection through the acknowledged write. Abort on loss or substitution. Test with a simulated session before enabling hardware support. The user chooses an owner, confirms key replacement with biometrics and enters the displayed six digits to activate. If confirmation is uncertain, verify the credential before enrolling again.

## Related references

- [Phone NFC dispatch and lock behavior](../android/phone.md#stickers-nfc-tap)
- [Trigger schema and reader overrides](../trigger/schema.md)
- [Personal cards and agendas](../school/README.md#nfc-personal-cards--tap-to-agenda)
- [Reading sessions](../school/reading-sessions.md)
