# Demo household

A complete household of fictional people, so Dayside Station can be shown, tested and demonstrated without anyone's real data. The people are characters from old stories, comic strips and cartoons, all in the public domain in the United States. Use only these early versions: later designs, and names used as logos, can still be protected.

| Username | Name | Who | Type | Group |
|---|---|---|---|---|
| `olive` | Olive Oyl | Runs the household; the administrator. Teaches, plans, pays the bills. | owner | primary |
| `popeye` | Popeye | Rides the bike; one ride short of the weekly goal. Eats his spinach. | adult | primary |
| `robin` | Robin | 13: the main School learner; archery, workouts, and gives his coins away. | child | primary |
| `mickey` | Mickey Mouse | 10: whistles, plays piano and games, and saves his coins. | child | primary |
| `winnie` | Winnie the Pooh | 4: preschool apps, humming, and a great deal of honey. | child | primary |
| `sherlock` | Sherlock Holmes | A guest: chess, puzzles, and very thorough notes. | adult | family |
| `dorothy` | Dorothy Gale | A guest, 12: visits for films, games and singalongs. | child | family |

Ages are set relative to 2026 so every feature has someone to use it.

## Files

`data/` has the same layout as the `data/` folder the Compose file mounts into the container. Every file is a template named `<name>.example.yml`. Rendering copies the tree, renames each one to `<name>.yml`, and fills in every `{{VARIABLE}}` from a values file.

| Variable | Used in | Example |
|---|---|---|
| `HOUSEHOLD_NAME` | `household/household.yml` | `The Oyl House` |
| `TIMEZONE` | `system/config/system.yml` | `America/New_York` |
| `PUBLIC_HOST` | `system/config/domains.yml`, `household/hardware/devices.yml` | `dayside.example.com` (the name people open in a browser) |
| `LAN_HOST` | `system/config/domains.yml` | `192.0.2.20:3111` (host and port on the LAN; use your server's own address) |

Also included: a kitchen display at `/screen/kitchen` (`household/screens/kitchen.yml`) built only from widgets that need no outside service, a device list with the parents' phones, two stand-in cameras and the living room TV, which is any browser with `/screen/living-room` open (no tablet or speaker), a job list with one job that is off and stays inside the station (`system/config/jobs.yml`; most jobs reach an outside service, so the demo runs none), and the player config (`household/player/config.yml`: automatic quality step-down and the playback context, see [Playback quality](../../reference/player/playback-quality.md#playback-context)), and the Library page (`household/media/config.yml` with `household/media/library.yml`: shelves of the household's libraries grouped by use, see [Library](../../reference/media/library.md)).

## Render it

```bash
cat > demo.values <<'EOF'
HOUSEHOLD_NAME=The Oyl House
TIMEZONE=America/New_York
EOF

bash tools/config/render-examples.sh __docs/configuration/demo/data ./data demo.values
```

The script refuses to write into a `data/` folder that already holds files, and fails if any `{{VARIABLE}}` is left without a value.

## Demo mode

The files above are the household's settings. Its activity (today's budget, meals, workouts, notes) is generated while the demo runs, because a prepared copy would be out of date the next morning.

The easiest way to run it is the demo image, which renders the household on first start and keeps it current. See the comments in [demo.Dockerfile](../../../tools/docker/demo.Dockerfile).

- The demo container runs the generator before the server starts and every 15 minutes after that ([demo-entrypoint.sh](../../../tools/docker/demo-entrypoint.sh)). During a recording take it changes nothing; the first run after the take catches up. The server has two pieces of demo code: a [filmed ride](../../../__app_modules/wellness/recording/docs/display.md#the-workout-a-take-leaves-behind) is saved as a workout only here, and [pages from before a retake](#pages-that-were-open) are refused only here.
- The generator needs the `demo-seed.marker` file, which only this template carries. Without it, nothing is generated and filmed rides are not saved.
- The normal server image does not contain the generator.
- What people wrote, own, plan and like is data: readable files in [content](content). Their dates count from the day the demo runs, such as `2 days ago` or `in 3 days`. The scripts only turn those into real dates and add what has to be worked out, such as heart rates and balances.
- Coins for the current UTC day are added only at start-up. After that they arrive once the day is over, so the generator never writes the coin file the server is using.
- Coins are live: the running app pays for a finished workout, School work and an approved job. Before the server starts, the generator pays for all the work it made up, with the app's own rules and payment names ([earned.mjs](../../../tools/config/demo/household/earned.mjs)), so the app finds it paid. Work the generator adds while the server runs is paid by the app, once.
- Robin, Mickey and Winnie have jobs ([store.yml](content/household/store.yml)). At each start the past ones are paid, one waits for a grown-up and today's others are still to do. While the server runs, jobs belong to the visitors.
- What they buy, give, save and invest is planned by weekday in [coins.yml](content/household/coins.yml) and goes through the app's own shop, bank and ledger. The companies in [store.yml](content/household/store.yml) are made up, and their prices move by weekday without the internet.
- Most activity follows a four-week script that repeats ([script.mjs](../../../tools/config/demo/script.mjs)), so a date always shows the same events. Stories that must be current, such as a returned worksheet, are placed a number of days before today.
- Today fills in as the day goes on. Entries that people add while trying the demo are kept.

To run the generator by hand:

```bash
node tools/config/seed-demo-activity.mjs --data-dir ./data --media-dir ./media
```

Add `--server-running` when a server is using the same data folder. `--now` and `--seed` make a run repeatable, `--areas` limits it to some apps, and `--dry-run` prints counts without writing.

Then start the container and sign in as `olive` after setting a password for that account (see [Starter configuration, step 3](../starter/README.md#3-set-the-administrators-password)).

## Do it again

To film or show something more than once, start from a named moment. Each time, the demo gets a whole new household at the same point of the same story, dated from now.

In the demo's Admin, open **Director** (`/admin/director`), choose a moment and press Start. The page follows the start through the restart, then shows what to do next and an Open button. Only a household administrator can use it, and only the demo household has it. A real household can have a link to it: write the demo's address in `data/household/demo-station/config.yml` as `url: https://demo.example.com`. Its Admin then lists Director too, with a button that opens the demo's own. The two stations stay strangers: the person signs in at the demo, and neither station calls the other. Starting is off while a recording take is open. Where recording is set up, the same page [runs the take](../../../__app_modules/wellness/recording/docs/display.md#running-a-take-from-admin).

The chain icon beside a scene or moment copies a link to it: `/admin/director?scene=<id>` or `?moment=<id>`. Opening such a link changes nothing. It shows the scene, or asks whether to start the moment.

The same from a terminal:

```bash
docker exec dayside-demo demo-moment list
docker exec dayside-demo demo-moment start popeye-one-ride-short
```

`dayside-demo` is the name of your demo container. The command says which page to open and what to do there. The demo stays up while the new household is made, then the server restarts.

- **You stay signed in.** The account and password of the household's head (`olive`) are kept. Everybody else is signed out, and what people added or changed is gone.
- **Open pages reload by themselves**, on phones and screens too, usually within a minute of the restart. What they were still holding for the old household is dropped. See [Pages that were open](#pages-that-were-open).
- **The previous household is kept** in `data/.demo-retake/<time>/old`, one retake back. Older ones are removed.
- **If something is missing, nothing changes.** The command says why: the paused episode needs ffmpeg, a filmed take has to be ended and handed back first, and a demo with separate household accounts (Identity & Access) cannot be retaken yet.
- **Popeye's ride starts on Monday at a quarter to nine.** Before that he has not ridden this week. On other days it always works.
- **If the container stops half way**, the next start finishes the move before the server runs.

How the last start went is in `data/.demo-retake/last-start.json`, whichever way it was started. That folder stays in place when the household is replaced. If the command is killed, the Director shows the start as stopped.

The moments are written in [moments.yml](content/moments.yml). A new one can start from `new-household`, `established` or one of the stories there; a new kind of story also needs a check in [moments.mjs](../../../tools/config/demo/moments.mjs).

### Pages that were open

Every demo household has a random id in `data/system/demo-seed/household-id`. A retake brings a new one. A demo from before there were ids gets one the next time its container starts; reload its pages once then.

The server writes the id into each page it serves, and the page sends it back with every request and WebSocket. The server refuses another household's id with `409` and the code `demo_restarted`, before anything has read the request. The page then reloads. If three reloads within a minute do not help, it shows a bar to tap and tries once a minute.

- **Changes and WebSockets** from a page need the id. A page without one is refused too.
- **Reads** are refused only with another household's id. Pictures and films cannot carry one.
- **What a page saved in the browser** is kept apart for each household, so a later one never finds it. The sign-in and the name of the screen are carried over.
- **Study links and game tickets** from before the retake no longer work. Get new ones from the new household.
- **Programs and devices** need no id and keep working: `dscli`, sensor bridges, relays, the phone app and the demo's own helpers. A phone that was enrolled in the old household has to be enrolled again. The phone app may still send playback positions it kept while it was offline.
- **The recording display** has its own port and its own access code. A take has to be over before a retake, so its page asks for a new code.

An ordinary household has no id, and none of this applies to it. The same is true in development, where Vite serves the pages. The code is [demoFence.mjs](../../../__backend/src/0_system/http/demoFence.mjs) and [demoPage.mjs](../../../__backend/src/0_system/http/demoPage.mjs).

## Trying the devices

Open any app and press **Devices** at the right edge of the page, or open **Devices** in the demo's Admin (`/admin/virtual-devices`). Every device the house owns is there: heart rate straps, bikes and their buttons, the punching bag, the step, the skipping rope, scanners, cards, fingers, the kitchen scale, the piano, the printers, the answer card reader, the TV and the cameras. What it does reaches the app the way the real device's messages do. Sign in as `olive` to use it.

- **Everybody shares them.** The top of the panel shows what is running and who started it. Anybody can press **Stop everything**, and whatever is held ends by itself after 15 minutes.
- **Break one:** choose Disconnected, Low battery or Stuck on its last reading beside its name.
- **Scan something to play:** open `/screen/living-room` in another tab first, then scan Kitchen Waltz or Rain on the Roof. It starts there after a few seconds.
- **Scan a food** with Olive's or Popeye's scanner, and it is in that parent's Health for today.
- **Play the piano:** open a Piano page, then touch the keys or play a tune. It sounds in the browser that shows the piano, once you have touched that page. A MIDI keyboard plugged into your own computer works as well.

- **Print and read back:** print a worksheet in School, open it under Paper printer, then feed its answer card to the reader: all right, one wrong or blank. Choose Out of paper or Offline beside a printer, and the app says that nothing came out.
- **Steer the TV:** with `/screen/living-room` open and something playing, skip ahead, pause it, or play the last seconds to see it finish.
- **Ring the bell:** the front door shows in a corner of `/screen/living-room` for a few seconds. Whoever rang stands at the door in that picture until it goes. Somebody who comes, a cat or a car is in the picture and named by a badge, there and on the camera at `/home`, under Cameras.

What the devices are and how to add one is in [Virtual devices](../../reference/devices/virtual-devices.md).

## Filming a scene

Admin, Demo, Director lists **scenes** above the moments. Press **Set the scene**: the demo starts at the scene's moment and the pages for everybody in it open in windows of their own. When it says Ready, press **Begin**. Each step says what the people do now and waits for **Next**, for up to an hour. The windows of a scene have no **Devices** button, so that it is in no picture. **Again from the top** puts everything back.

| Scene | Begins at |
|---|---|
| Saturday morning jobs and pay | Saturday jobs |
| Robin's piano practice | An ordinary day |
| A family workout with a race | An ordinary day |
| Mickey's worksheet, printed, marked and paid | A worksheet to do |
| Olive's kitchen: scan, weigh, see it in Health | An ordinary day |
| The bell in the middle of a film | The episode paused half way (needs ffmpeg) |

A page for somebody else's tablet can be opened there instead: its address is under the scene. The scenes are written in [virtual-devices.example.yml](data/household/hardware/virtual-devices.example.yml).

### Rehearse before a shoot

```bash
DEMO_PASSWORD=… node tools/config/rehearse-demo.mjs --url https://demo.example.com
```

This plays every scene in a browser with the Director's own buttons, while [actors](../../../tools/config/rehearse-demo-actors.mjs) do what the steps tell people to do. It checks what each scene promises, then sets the scene again and checks that every number is as it was. It takes about half an hour. Everything people added to the demo is lost, as with any start.

- It runs from a checkout with its packages installed (`npm ci`, `npx playwright install chromium`), and refuses any address that is not a demo. The password is that of `olive`.
- `--scene olives-kitchen` plays one scene. `--out folder` says where the report goes; otherwise it is a new folder among the temporary files.
- The folder holds `report.md`, `report.json` and a picture of every window at every step. The exit code is 1 when anything failed. A scene that cannot be played is a failure.
- When only numbers differ, a scene is played a second time, because the demo's own day goes on meanwhile. The report says so.
- A new scene, or a new step in one, needs its actor too. A test compares the two.

## Trying Fitness

- **A live workout:** open `/fitness/users`, press **Devices** and play **Popeye and Robin race**.
- **Skyline Glider** (`/fitness/module/skyline_glider`): tap a rider and Start in the game, then set The Spinach Cycle to 80 in the Devices panel and press Pedal. Faster climbs, slower sinks. Robin, Mickey and Winnie have to finish their schoolwork first; Popeye, Olive and Dorothy can always fly.
- **Vibration monitor** (`/fitness/module/vibration_monitor`): hit The Sailor's Bag from the Devices panel, once or in rounds.
- **Camera** (`/fitness/module/camera_view`) shows your own camera, if you allow it.

## Trying School

Open `/app/school`. It asks for a code, which a learner normally reads off a printed agenda. These codes always work, and each opens whatever that learner has next in the subject:

| Subject | Robin | Mickey Mouse | What opens |
|---|---|---|---|
| French | `100004` | `200004` | A five-question quiz on the screen. Robin's was sent back for another try |
| Shakespeare | `100003` | | A five-question quiz on the screen |
| Reading | `100005` | `200005` | The learner's books, to log pages |
| Math | `100001` | `200001` | A worksheet to print |
| Science | `100002` | `200002` | A worksheet to print |

- In a browser you can also click a subject circle next to a learner's name, without a code.
- The codes are in a note to each learner, on the teacher's page and on that day's agenda.
- Two of Robin's quizzes were sent back, and wait for another try on every day. His last French quiz (`100004`) is answered again on the screen, all five questions. The other is a worksheet, `100001` or `100002` depending on the day: a fresh sheet is printed with the questions he missed, and its card goes into the answer card reader under Devices.
- Four correct answers out of five pass a quiz. Below that, **Try again** starts the lesson's next attempt.
- A learner does one lesson a day in each subject, so after a pass the code says it is done until tomorrow.
- A code can also find nothing to do: Mickey's math waits for a teacher to read one answer, and a finished subject says so.
- What is printed is kept, and can be opened under Admin, Virtual devices, Paper printer. The latest worksheets of the made-up lessons are there from the start.
- **My lessons** and **Admin, Lessons** hold lessons people write themselves: a parent's draft, two that students are preparing, and one waiting for review.

The codes are written in [codes.yml](content/school/codes.yml) and the lessons in [lessons.yml](content/school/lessons.yml).

## Adding to it

When a feature gains an example configuration, add it here as `<name>.example.yml` at the path the server reads, with `{{VARIABLE}}` for anything that differs between installs (addresses, time zones, credentials). List each new variable in the table above. Never put real names, addresses, device IDs or credentials in these files: they are public.
