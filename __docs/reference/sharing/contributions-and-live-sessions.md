# Contributions and live sessions

Someone outside the household can help direct something live, or leave something for later. They open a link or scan a code. No account, app or VPN is needed for a one-time contribution.

**Status: design.** It builds on the [guest architecture](guest-architecture.md) and the [relay protocol](relay-protocol-v1.md).

## Two shared contracts

| | **Live Sessions** | **Contributions** |
| --- | --- | --- |
| For | Things that happen together, now | Things left for later |
| Shared part owns | Who is present, control leases, event order, stopping | Intake, limits, review state, consent, attribution, withdrawal |
| App owns | What a command does, its state, scores and records | Whether the content is valid, where it is stored, when it appears |
| Kept afterward | Nothing, unless an app saves it | The submission, then the app's own record |
| Home | `__capabilities/sharing`, `live` | `__capabilities/sharing`, `contributions` |

An app never hands its data model to the shared part. It registers operations, and it commits its own records.

## Actions

Each action is its own permission. Having one never implies another.

| Action | Means | Leaves a record |
| --- | --- | --- |
| View | Open something already saved | No |
| Observe | Watch live readings or video | No |
| React | Send a small signal, such as applause | No |
| Communicate | Talk by voice, video or text | Only with recording consent |
| Direct | Change what is happening, with a lease | Command log |
| Demonstrate | Show an example that is never scored | No |
| Participate | Take part, with a result of one's own | The app's result |
| Annotate | Attach a note to a point in something | Contribution |
| Contribute | Send something new | Contribution |
| Assign | Propose what someone does next | Proposal, then the app's assignment |
| Curate | Arrange approved items | The app's list |
| Review | Accept or refuse others' contributions | Decision |

Review and Curate stay with the household unless an owner grants them by name.

### Grants

| | One-time | Standing | This session only |
| --- | --- | --- | --- |
| Example | "Send photos to the party" | "Piano teacher" | "Coach today's workout" |
| Opens with | A link or code | An enrolled device | An approval in the home |
| Ends | After use, or at a set time | When an owner removes it | When the activity ends |
| May include | View, React, Contribute | View, Annotate, Assign | Observe, Communicate, Direct, Demonstrate |

A guest who may only contribute sees a form and their own submissions. They cannot list, count or open anyone else's.

## Who does what, by app

First column in **bold** is a candidate first experience.

| Experience | App | Guest actions | Stays in the app |
| --- | --- | --- | --- |
| **Family story sessions** | Photos | View, Direct (page, zoom, point), Communicate, Contribute (recording) | Photo dates, names and captions, changed only after review |
| **Remote piano lesson** | Piano | Observe MIDI, Direct (passage, tempo), Demonstrate, Communicate | Scoring. [`learnCoach.mjs`](../../../shared/music/learnCoach.mjs) resumes when the teacher lets go. Teacher notes never count |
| **Coaching between lessons** | Piano, Fitness, School | View one recording or result, Annotate, Assign | The assignment, once approved |
| **Household programming** | Media, Art | Contribute | Schedule and playback |
| **Gathering by QR code** | Party games, Media | Contribute, React, Participate | Votes, scores, what reaches the TV |
| Fitness coach | Fitness | Observe, Direct (pause, timer, exercise, music), Communicate | Participants, credit, rules |
| School tutor | School | Direct (slides, prompts), Annotate, Communicate | Answers and progress |
| Watch party, joint workout | Media, Fitness | Direct (play, pause), React, Communicate | Local playback. Each home plays its own copy, or a permitted stream |
| Phone as a second camera | Fitness | Contribute (live video) | It joins an existing participant and adds none |
| Recipe narration, family history, memorial | Photos, Media | Contribute | Archive |
| Reading buddy | School | Observe the page, Communicate, Annotate | Reading record |
| Sitter handoff | Home | View today's notes, Contribute a report | Household notes |
| Time capsule | Media | Contribute, sealed until a date | The opening date |
| Expert notes | Any | View one item, Annotate | The item |

## Directing: the control lease

```mermaid
stateDiagram-v2
  [*] --> Local
  Local --> Offered: Guest asks to direct
  Offered --> Leased: Home accepts
  Offered --> Local: Refused, or 30 s pass
  Leased --> Leased: Renewed every 10 s
  Leased --> Local: Home takes over
  Leased --> Local: Guest lets go
  Leased --> Local: 30 s without renewal
```

- **The home always wins.** Any local touch takes control back at once.
- One guest directs at a time. A lease covers named commands, such as `piano.tempo.set`, and nothing else.
- When a lease ends, the app returns to a safe state: the lesson coach resumes, video keeps its last state, held MIDI notes are released.
- Each command carries the lease number and a rising count. A command from an old lease, or one already seen, does nothing. After a reconnect the guest first receives the current state, then sends new commands. Old ones are not repeated.

## Contributing: from arrival to use

```mermaid
stateDiagram-v2
  [*] --> Uploading
  Uploading --> Refused: Wrong type, too large, unsafe
  Uploading --> Pending: Received and checked
  Pending --> Approved: Reviewer accepts
  Pending --> Rejected: Reviewer refuses
  Pending --> Withdrawn: Guest withdraws
  Approved --> Scheduled: Given a time or place
  Scheduled --> Delivered
  Approved --> Withdrawn: Guest asks, owner agrees
  Rejected --> [*]: Deleted after 7 days
  Withdrawn --> [*]: Deleted
```

Nothing reaches a screen before approval. An owner can choose automatic acceptance for one link, one kind of content and a set time. The home shows that it is on, and the audit records it.

Each submission keeps:

| Field | Why |
| --- | --- |
| Who sent it: the session, and the name the guest typed, marked as unverified | Attribution |
| What it is about: a photo ID, measure, answer or event | It returns to the right place |
| When it was sent, and when it was made if known | Order and history |
| Consent: who agreed to be recorded, to what use, when | Proof, and the right to change one's mind |
| Who may see it, and until when | Privacy and cleanup |
| Request ID and content hash | A repeat does not make a second copy |

**Ending access is different from deleting.** Removing a guest stops new submissions. What the household accepted stays until someone deletes it, and the guest page says so before sending.

## Safety

- **Uploads.** Limits per link: 25 files, 50 MB for a photo or voice clip, 500 MB for a video, 2 GB in all. The server reads the real type from the file, writes a clean copy without location data, and serves it from a separate address. These numbers are starting values and an owner can change them.
- **Abuse.** Limits per link and per address, and one button in the home that closes a link and hides everything it brought.
- **Children.** Anything that shows, records or messages a child needs a guardian's grant. A guest never has a private channel with a child: the home shows that the session is on, and a guardian can join or stop it.
- **Recording.** It starts only after everyone on the call agrees. An indicator shows on every screen and in the guest page. Anyone can stop it at once. If someone withdraws consent, their track is deleted, and a mixed copy that includes it is deleted too.
- **Audit.** Grants, leases, reviews, recordings and deletions are recorded with the guest session. The content is not.

## Three things followed from end to end

| Step | Live command: teacher sets the tempo | Passing event: heart rate | Lasting contribution: a story |
| --- | --- | --- | --- |
| Sent as | `piano.tempo.set`, lease 3, count 12 | Stream `metrics.live`, newest only | Upload, then `stories.submit` |
| Checked by | Session, policy, then the lease | Session and policy, for each value | Session, policy, type, size, consent |
| App does | Changes the tempo and shows it | Nothing | Saves audio and photo times as pending |
| If repeated | Same count: ignored | Older number: ignored | Same request: same answer. Same hash: one copy |
| If the connection drops | Lease ends after 30 s, the coach resumes | Values are lost, by design | The upload resumes. Nothing is saved until complete |
| Remains | One line in the command log | Nothing in Sharing. The workout keeps its own readings | The submission, then a story when approved |

## Walkthroughs

### Grandma records a story

She opens the link and sees the photos with a large **Record a story** button. She agrees to be recorded, talks, and turns pages as she goes. The app saves her voice as its own track, with the time at which each photo was shown. At the end she can listen, send or discard.

| Case | She sees | Saved |
| --- | --- | --- |
| It worked | "Sent. The family will listen before it is added." | Pending story: clip, photo times, name, consent |
| Not allowed | "This link lets you look at photos." No record button | An audit line |
| She taps Send twice | "Sent" once | One story |
| The owner ended the link mid-recording | "Sharing has ended. Your recording was not sent." The clip is still on her device to save | Nothing |

In the home, a reviewer listens. Suggested names, dates and captions appear beside the photo as suggestions, with doubts kept ("around 1962?"). Each is accepted on its own. An accepted clip can be played with its photo.

### A teacher leaves feedback for tomorrow

She opens one practice recording from her enrolled device, stops at measure 12 and writes "left hand softer". She proposes measures 9 to 16 at 70%.

| Case | She sees | Saved |
| --- | --- | --- |
| It worked | "Waiting for a parent" or "Added to tomorrow", depending on the household's setting | Annotation at measure 12, and a proposal |
| Not allowed: another child's recording | "You don't have access to this." | An audit line |
| Sent twice | One note | One annotation |
| Relationship ended overnight | "This link is no longer active." | The accepted note remains. A waiting proposal is refused |

The next lesson opens with the note and the passage. The learner's score comes only from their own playing.

### The party code has expired

A cousin scans the poster the next morning.

| Case | They see | Saved |
| --- | --- | --- |
| Expired | "This party has ended." No names, photos or address | Nothing |
| A photo sent during the party and still waiting | It stays in review for the owner | Unchanged |
| Page still open from last night | The next tap says the party has ended | Nothing |

## What to build, in order

| | Slice | Needs | Proves |
| --- | --- | --- | --- |
| 1 | **QR gathering, photos only.** One link, one form, review in the home, approved photos on the TV | Sharing sessions, container relay or local network, upload checks | Contribute, review, expiry. Works on home Wi-Fi with no cloud |
| 2 | Family stories, recorded alone | Slice 1, consent, photo times | Provenance and review of suggestions |
| 3 | Coaching between lessons | Enrolled devices, proposals | Standing relationship, Assign |
| 4 | Family stories, together | Live Sessions, leases, call media | Direct and recording on a call |
| 5 | Remote piano lesson | Slice 4, MIDI streams | Safe fallback, no credit for the teacher |
| 6 | Fitness coach, School tutor, watch party | Slices 3 to 5 | Reuse across apps |

**Start with slice 1.** It has the smallest guest surface, no live media, and it uses every part of the contribution path. Household programming then reuses it with a schedule.

### Tests to write with slice 1

1. An upload-only guest asks for the list, the count and another guest's file. All are refused.
2. A file with a false type, one too large, and one with location data. Two are refused, and the third is saved without the location.
3. The same photo sent twice, before and after losing the connection. One copy.
4. A pending photo is requested by a TV, a member and a guest. Only a reviewer can see it.
5. The link ends during an upload. Nothing is saved, and the temporary file is gone.
6. Withdrawal before and after approval.
7. Automatic acceptance for photos does not accept a video.
