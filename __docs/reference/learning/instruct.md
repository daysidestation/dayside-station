# Instruct

Open `/instruct` with a verified adult household administrator or owner account.
**Courses** opens first. Choose a learner to narrow the list and review work.
**Needs review** counts the chosen learner's items; the queue it opens lists every
learner. Each course row has a cover. A course without art shows the empty poster
slot. People appear by their picture, or the house picture when they have none.
**People** shows the selected learner’s week, feedback and instructor relationships.
**Today** includes outstanding work and appointments. **Tools** opens the School
workspace. Both `/school/teacher` and `/school/teacher-next` open inside the same
shell, including bookmarked records, study days, return links and fragments.

## Visit a place in the house

**Lessons** opens with every place that takes a call: pianos, and household screens with a camera. Press **Call**
beside one. Before you call, each place shows what is open on its screen, how far in it is and who is using it. The
first two are the place's [DeviceSnapshot](../devices/device-snapshot.md). Who is there is added for instructors only,
from the person chosen on that screen; a guest is not named. A piano opens [its own lesson](#call-a-piano). A screen opens a visit, which is a video call that you can
do things together in. Any place takes any of them.

- A screen set to `drop-in` opens at once with its camera and microphone on. One set to `ask` rings with both off until
  someone presses **Answer** or **Not now**, and gives up after a minute ([settings](#offer-a-screen)).
- With nothing open, both ends show the two faces. **Stop camera** and **Mute** work at any time.
- With nothing open, the screen shows the faces **Side by side** or **One large**.
- Either end can change the layout of the other screen: **Faces**, the material and faces, or the material only. With the material only,
  its buttons go away after five seconds and come back with any press.
- Television remote: the arrows move between the buttons, or go to material that uses them, such as a book. Back goes to **Leave**, and
  back again leaves.
- A reload at the screen returns to the visit and the same place in the material. The end of a visit puts back what the screen had open.
- Both ends must be on the home network.

### Do something together

**Lineup** offers everything there is to do. Choose one, pick or make an item, and it joins the lineup, which this browser
keeps for the next visit. This works before a call, while a screen rings and during the visit. Press the item's button to
open it on both screens. Whoever leads moves it and the other end follows; one button hands that over and takes it back.
Another item can be opened at any time in the same visit.

| Activity | Pick | Whoever leads |
| --- | --- | --- |
| **Read together** | A comic or picture book from the Library. **Look inside** opens a series | Turns pages with the arrow keys or by pressing a side |
| **Watch together** | A film or an episode from the Library. **Look inside** opens a show | Plays, pauses and moves the video. Each end has its own copy and its own loudness |
| **Coach sets** | One exercise on each line, such as `Squat 3x10` | Counts with the green button, the space bar or `+`; `-` takes one off. **Set done** or Enter closes the set and starts the rest clock. Press an exercise to change the order |
| **Count down** | A number of minutes | Starts, pauses and resets the timer |
| **Play chess** | Who is at the screen | Each player moves on their own turn. Nobody's game time is used. Closing the board keeps the game. Offered only during a visit |
| **Share my screen** | A tab, a window or the whole screen, asked for by the browser | Nobody. **Stop sharing** closes it, and so does the browser's own button. Offered only during a visit, and not kept in the lineup |

A shared book or video is not counted in anyone's history. The counts of a set list stay under it in this browser and are
not added to a Fitness session.

A page that stays open keeps its app. In the gym the instructor is a card among the riders, and on the kids' tablet they sit
at the partner's place beside a chess board. Without room there the call covers the page. A page that takes calls
itself is asked first, and answers within a second and a half; otherwise the call opens its own page on that screen. While both are possible the instructor
chooses **In Fitness** (or the app's name) or **Full call**. An emergency lockdown covers the visit.

### Add an activity

Instruct and the visit pages know no activity by name. Each one is an object written in the app that owns its material:
how it is offered, how an item is picked, how each end draws it and what a valid place in it is.
[`providers.mjs`](../../../__capabilities/calling/portable/providers.mjs) describes the shape. Add it to the list in
[`stageProviders.js`](../../../frontend/src/composition/stageProviders.js); both ends load that list, and a test checks
every entry in it.

### Offer a screen

A screen that takes Home Line calls is offered already. For any other, or to change how one answers, set `visits` on
the device in `devices.yml`. A device without `content_control`, such as the gym's, is visited over the Fitness page it
already has open:

| `visits` | An instructor's visit |
| --- | --- |
| `ask` (default for a screen with `video_call: true`) | Rings until someone answers |
| `drop-in` | Opens by itself, with the camera and microphone on |
| `off` | The screen is not offered |

The screen opens at its everyday volume (`default_volume`, where the device has one). A television that
was just turned on takes it a few seconds later. An item from the lineup can be opened
before anyone answers; it is there when they do. The instructor's own sliders set how loud each voice is on top of that.

## Call a piano

Press **Call** beside a piano in **Lessons** to teach whoever is there. Nobody at the piano signs in, and no assignment or schedule is needed.

- Voice goes both ways. The piano tablet has no camera. **Show my face** sends the teacher's
  webcam to it and can be switched on or off during the call.
- Every MIDI keyboard on the teacher's computer is used (Chrome or another browser with Web MIDI).
  Without one, press the keys on the screen. Both sides see both keyboards.
- The teacher's keys are orange and the learner's blue, on both screens.
- **Sounds on their piano** plays the teacher's notes on the real piano. Turned off, the keys only
  light up on the tablet. The teacher's notes and pedal never count as the learner's playing.
- The teacher sees what the learner has open: the piece, its bars, the hands and the cursor, drawn on
  the teacher's page from data. No picture of the screen is sent. Away from sheet music it names the
  place that is open.
- The teacher sets **Their sound here**, **Your voice there** and **Your keys there**. The tablet has
  the teacher's voice too, and both ends show the same level.
- The call plays from the piano's Bluetooth speaker. When that is not connected, both ends say so.
- The tablet can mute, leave, or make the call smaller to keep a score or a game in view. A call that
  arrives while music is open starts small.
- A reload at the piano returns to the call. Closing the teacher's page ends it. A line that stays
  down for 20 seconds ends too.
- Both ends must be on the home network, because the call goes directly between them.

The piano settings (`piano/config.yml`) say how a piano takes a call. Set `lessonCalls` for every
piano, or inside one entry of `pianos`:

| `lessonCalls` | A teacher's call |
| --- | --- |
| `ask` (default) | Rings on the tablet for 45 seconds until someone presses **Answer** or **Not now** |
| `drop-in` | Opens by itself, with the microphone on |
| `off` | The piano is not offered |

A change applies to the next call. Listing places needs `instruct.calls.read` and calling one needs
`instruct.calls.write`. Both belong to a household administrator. [How a call works](../call/README.md#a-teachers-call-to-a-piano).

## Teach a lesson

1. For a one-off exercise, open **Lessons**, enter instructions and choose **Prepare lesson**.
   Take control, start, repeat or hold, then resume and finish. A local prompt has
   no enrollment or calendar. No call is required.
2. For recurring work, open **Courses → Library**. Create a lesson or an ordered
   program. Give each activity a stable slot, choose its materials and decide what
   advances it. Publish and adopt a revision to make it available for enrollment.
3. In **Courses → Schedule**, choose that revision. Preview weekly meetings, specific
   dates or on-demand steps. Check the time zone, daily rollover and first date.
   Preview assumes successful participation and saves no progress. Enroll each learner
   separately. A skipped date consumes no item. Moving a date keeps its original key.
4. Open a released assignment in **Lessons**. First launch freezes the selected plan.
   A delayed choice is a separate adjustment. Publishing or adopting a later revision
   leaves existing enrollments pinned.
5. Review missing results, substitutions or decisions in **Today**. A native result
   belongs to its original learner, slot and step. A retry or late result can advance
   that step once. **Finish** closes the session. It cannot establish mastery.

### Edit in the Library

The Library saves a draft against the revision it last saw. When a save reply is
lost, or the item was saved from another tab, the next save reads the current copy.
If that copy is this editor's own work, or still its starting point, the editor
follows the new revision and carries on. Otherwise it says the lesson was changed
elsewhere. **Keep my edits** saves over the newer copy. **Load the newer version**
replaces the edits on screen. Leaving an editor with unsaved edits asks first, for a
link, a tab, Back and closing the page.

The preview compares a draft with the adopted revision: activities added, changed,
moved and removed. A reordered lesson or activity counts as moved. A cue's Favorite
mark is not published, so it never counts as a change. An unnamed activity is
numbered within its own lesson in both the Library and the Schedule grid.

| Activity | What to expect |
| --- | --- |
| School | Keep the pending answer while presenting a clip. Return to the same question or reader position. Use School tools for grading, regrades, attestations and frozen records. |
| Piano | Choose a scale or a pinned MusicXML passage. Switch from demonstration back to practice before checking a learner’s take. Piano evaluates and stores the attempt. |
| Fitness | Use sets, rest timers and manual counts or confirm a completed full video. A looping demonstration earns no workout credit. Pulse sharing requires consent. |
| Presentation | Preview a cue privately. Use the overlay for a trimmed or looping clip. External screens accept whole clips at normal speed with original audio. A sent command can remain unconfirmed. Check the screen before continuing. |

In a guided lesson, an answer from the instructor's account is saved as assisted. It moves the lesson on, and it
never counts as the learner's independent work, earns a pass or gives a star.

### Recover or transfer control

Local takeover ends the previous direction lease immediately. Without renewal the
lease expires within 30 seconds. To transfer eligible assigned work, hold the lesson,
offer a handoff and accept it on the learner’s other authorized screen within a minute.
Resume explicitly. After a disconnect, reopen the unfinished lesson, check the current
step and take control again. Use **Reconnect** after automatic retries stop.

A command the lesson refuses, because another screen is directing or the step moved
on, changes nothing. The screen says so, stays connected and shows the latest step,
and a call in progress continues. An unanswered command still retires the connection
after 25 seconds. The server ties a call to its lesson connection, so that reconnect
ends the call, as does a finished session, lost access or leaving the lesson.

When the server closes the lesson on a screen, that screen cannot tell a direction
taken over elsewhere from ended access. It says both are possible and offers
**Reconnect**. A screen that is still authorized returns to the lesson.

A designated instructor's **Start**, **Pause** or **Resume** stays on screen until the
lesson answers. A refused tap says whether someone else is directing or the lesson
changed first. A tap made while disconnected says nothing was sent. An observer of a
School lesson sees "Watching only" above the slide controls.
If **Check receipt** appears, use it to reconcile the native save. Leave unresolved
work pending and inspect the native result before attempting another submission.

## Configuration and access

The installed household supplies School’s learner directory, provider services,
catalog permissions, local time zone and scoped IAM sessions. Configure
`instructionalAppointments` in School with stable participant and instructor IDs,
day, time and title. An unavailable schedule differs from a configured empty list.
Calendar names and selected profiles supply no authority.

What opens depends on how the station signs people in:

| Sign-in | Opens |
| --- | --- |
| [Scoped sign-in](../../runbooks/identity-access-rollout.md) | All of Instruct, by each person's permissions |
| [Live browser policy](../iam/browser-policy.md) on, no scoped sign-in | The parent side, for an adult household administrator |
| Neither | School's instructor tools only |

The parent side is Courses, People, Today, Tools, Library, Schedule, enrollment,
review, lessons directed in person and calls to a piano. Each request checks the session, the administrator role and the policy again,
and each change is audited. The administrator can also
prepare, start and direct a lesson in **Lessons**, with the learner beside them. The
lesson connection checks the session, the role and the policy with every message, and
one record per ten minutes says who directed. Clips can be found, planned and played.

Nobody else signs in. On a screen at home, the picked profile says who the learner is.
School and Piano show **My assignments** when that learner has a released lesson. Fitness, where
several people share one screen, shows it when any household profile in its settings has one, and
asks whose when more than one does. The
learner can read it there, and the instructor can call that screen from the lesson with
voice, camera or a shared screen. The learner accepts each call, and their microphone,
camera and screen start off. Anyone on the home network can pick a profile, so this
shows as much as School and Piano do. A page from outside the home network is refused.

Not available in this mode: instructors who are not administrators and the approvals
written for them, and handing direction to the learner's screen. The permissions are listed in
[`householdInstruct.mjs`](../../../__backend/src/5_composition/access/householdInstruct.mjs).

Without scoped sign-in, the old Teacher addresses still open School's instructor tools
for anyone School's own teacher rules allow. `/instruct` asks for the administrator
sign-in while the policy is on, and otherwise leads to those tools.

Keep restricted access disabled pending installation review. The household auth
setting `iam.households.<householdId>.instructDesignated` defaults to closed.
Opt-in also requires enforced and available scoped authorization, inherited route
admission and enforced live access. Verify the [API contracts](../../runbooks/api-contract-playbook.md)
and both HTTP and private stream isolation in an isolated installation first.

- A designated instructor needs a unique, active adult account with only the
  `instruct-only` role and no groups, explicit `instruct.enter` and
  `instruct.assigned.read` grants and an active relationship for that participant,
  discipline and run. Schedule, progress and live status are separately scoped.
  A matching denial wins. Mixed-discipline runs are excluded. Grade eligibility
  exposes no grade editor or submissions.
- Restricted guidance covers start, pause and resume of assigned manual prompts
  with separate authorization and local approval. A single-action approval expires
  after use. The signed participant path needs an unambiguous adult account mapped
  to the learner, explicit `instruct.participant.read` and, for interaction,
  `instruct.participant.write`. Use **My assignments** in the corresponding native
  app. Child accounts, anonymous guests and unbound shared screens cannot consent.
- Calls require separate media read and write grants on both endpoints, an eligible
  relationship and, by default, acceptance on every call. Listening, watching and
  presenting have distinct permissions. Camera, microphone and screen sharing each require an explicit action.
  Canceling screen selection leaves voice and the lesson intact. An authorized guardian
  can join the lesson or stop access from **People**. No new recording store is provided.
  If a revoke or stop does not go through, **People** says the access is still active
  and keeps the confirm step for another try.

### Joining a signed lesson

An instructor with standing course access still sends an invitation. For automatic
connection, the guardian must also authorize the literal action `dropIn` in the
instruction relationship for that account, learner, discipline and run. Use a
separate allowed row in `instruct/relationships.json` with its own ID so the
guardian can revoke it independently in **People**. The conditions are:

| Relationship for `dropIn` | What happens when the instructor calls |
| --- | --- |
| Missing, denied, expired or revoked | The learner must accept |
| `scheduled` | Connect automatically from `window.startsAt` up to, excluding, `window.expiresAt` |
| `standing` | Connect automatically for the lifetime of this grant |

Existing call permissions and the signed learner endpoint are still required.
The station records a drop-in separately from a learner accepting. The learner
can leave and must still switch on each local device. Revoking access tears
down the active connection. A household screen with a selected profile still
requires acceptance for an assignment call. Device visits have their own policy.

**Guardian present** appears on the next lesson update for other participants
when an owner or administrator has the lesson open. The indicator discloses no
identity. It disappears on refresh after the last guardian disconnects.
It grants no access to media, recordings, finances or private work.

### Rollback

Stop active calls, direction and presentation first. Revoke affected relationships
in **People**, withdraw the corresponding IAM grants and turn off the household
opt-in. Confirm existing and reconnecting clients lose access. For an authoring error,
adopt a known good publication for new enrollments and review existing runs individually.
For an application rollback, preserve the household’s Instruct library, runs, sessions,
relationships and native stores together. Restore the previous compatible application
and route registration as a unit. Verify both Teacher links and original native results.
Never recreate enrollments, replay uncertain writes or reset an unreadable history.

## Reproduce the sample checks

Run from the checkout with test dependencies installed. The journey uses temporary
household stores, synthetic identities and key presses, the installed Piano evaluator
and an in-memory attempt store. The Live UI uses the registered private protocol with
a simulated socket. HTTP checks need a local loopback listener.

```sh
npx vitest run --config tests/_infrastructure/config/vitest.config.mjs \
  __app_modules/learning/instruct/browser/InstructAcceptance.test.jsx \
  __app_modules/learning/instruct/browser/InstructJourney.test.jsx
npx vitest run --config tests/_infrastructure/config/vitest.config.mjs --maxWorkers=2 \
  __app_modules/learning/instruct/
npx vitest run --config tests/_infrastructure/config/vitest.config.mjs --maxWorkers=2 \
  __app_modules/learning/school/server/composition/instruction.test.mjs \
  __app_modules/learning/school/server/composition/schoolReads.test.mjs \
  __app_modules/learning/school/browser/teacher/instructPanels.test.jsx \
  __app_modules/learning/piano/server/application/PianoInstruction.test.mjs \
  __app_modules/wellness/fitness/server/application/FitnessInstruction.test.mjs \
  __capabilities/calling/browser/useInstructionMedia.test.jsx \
  __backend/src/5_composition/instructPresentation.test.mjs
npx vitest run --config tests/_infrastructure/config/vitest.config.mjs --maxWorkers=2 \
  __app_modules/household/agenda/ __app_modules/household/showrunner/ \
  __capabilities/series-planning/ __capabilities/presentation/
npm run audit:layers -- --strict
npm run audit:owners
git diff --check
npm run test:unit
npm run test:integrated
```

Before release, verify Piano mode validation and cleanup of invalid cues. Review grade
attribution, participant response fields, activity visibility without session access
and that a call survives a lesson reconnect, which needs a server change. These cases
have no automated check.

## Owner acceptance matrix

Repeat the checks with synthetic records. Record the
build, date, device and browser, actual outcome, any discrepancy and owner decision
for each row. Keep identities, tokens and private captures out of the report.

| Check | Existing sample evidence | Outstanding owner check |
| --- | --- | --- |
| Navigation | Both Teacher bases retain repeated query values, nested return, day and fragment. Browser checks covered phone and desktop filters and native panels. | Follow an old bookmark, switch learners, use Back, reload and inspect the same record. Confirm configured appointments and keyboard access. |
| Planning | The twelve-week preview writes no enrollment. Two learners reach positions two and one. Revision two leaves the first launch unchanged. | Skip a holiday, move a meeting, make a substitution and fill a waiting choice. Confirm each learner’s next assignment and review queue. |
| School | Sample interruption and handoff restored the pending question. Native regrade checks retained its original day. | Transfer from desktop to phone. Verify a single grade, the reader position and history. |
| Piano | A demonstration earns no credit. Duplicate checks preserve one attempt. Synthetic keyboards exercised passage practice. | Connect two physical MIDI inputs and check attribution, backing audio, latency and return from a clip. |
| Displays and Fitness | Shared target and Showrunner tests cover contention. Sample workouts exercised rest, volume ducking, consent and completion. | Use a TV and second screen. Test a busy screen, delayed stop, playback confirmation, speaker levels, exercise equipment and withdrawal of pulse sharing. |
| Access | Guest HTTP and private observation fail. Sample restricted sessions exercised consent, guardian stop, revocation and reconnect. | In isolation, verify real host routing, signed adult bindings, distinct scopes and denial during an active stream. Keep production opt-in off. |
| Calls and recovery | Sample calls used simulated devices. A paused local lesson resumed after restart. Native save checks covered missing acknowledgments. | With two physical devices, decline a call, cancel sharing, interrupt connectivity and check track teardown, takeover and exactly one native result. |
| Release | Sample checks support review only. | Review the unit and integrated test runs. Record owner UAT separately from an owner-authorized deployed end-to-end run and final signoff. |

## Teaching during a live activity

The activity declares the moves it supports for the current material. The
person directing the lesson can choose **Demonstrate**. A note or a Guided
Lesson example appears on the live view without submitting work. **Clear**
removes the example. **Your turn** returns to the same practice or question.
The learner can also take direction locally. The direction lease still decides
which screen can send commands. A handoff or disconnect discards the example.

**Watch** follows the existing live view. Piano shows the most recent pitch,
and Guided Lesson shows the current step. The coach sees a pulse only after
the learner shares it. Watch cannot turn on a microphone, camera or sensor.
Fitness supports Watch alone. Its own controls still run the workout.

The session remembers which activity revision was demonstrated, without the
example itself. A Guided Lesson answer on that revision counts as assisted.
The saved sitting and the last checked piano attempt remain the resume points.
Unsubmitted piano keystrokes belong to the local keyboard and do not travel
with direction. A direct piano call uses its own connection and has no record.

### Extending turns to a class

Keep one direction lease and address each move to a participant and activity
slot. Today the session supplies that participant. In a class, resolve the
recipient before calling the same provider. A demonstration for the class
creates an overlay for each authorised recipient. Each learner retains their
own sitting, revision, assistance marker, attempts, evidence and consent.
Handing the turn to one learner neither exposes another's work nor submits it.
A learner leaving clears their preview and any shared sensor reading.
