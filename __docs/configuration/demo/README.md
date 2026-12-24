# Demo household

A complete household of fictional people, so Dayside Station can be shown, tested and demonstrated without anyone's real data. The people are characters from old stories, comic strips and cartoons, all in the public domain in the United States. Use only these early versions: later designs, and names used as logos, can still be protected.

| Username | Name | Who | Type | Group |
|---|---|---|---|---|
| `olive` | Olive Oyl | Runs the household; the administrator. Teaches, plans, pays the bills. | owner | primary |
| `popeye` | Popeye | Rides the bike; one ride short of the weekly goal. Eats his spinach. | adult | primary |
| `robin-hood` | Robin Hood | 13: the main School learner; archery, workouts, and gives his coins away. | child | primary |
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

Also included: a kitchen display at `/screen/kitchen` (`household/screens/kitchen.yml`) built only from widgets that need no outside service, an empty device list, a job list with one job that is off and stays inside the station (`system/config/jobs.yml`; most jobs reach an outside service, so the demo runs none), and the player config (`household/player/config.yml`: automatic quality step-down and the playback context, see [Playback quality](../../reference/player/playback-quality.md#playback-context)), and the Library page (`household/media/config.yml` with `household/media/library.yml`: shelves of the household's libraries grouped by use, see [Library](../../reference/media/library.md)).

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

- The demo container runs the generator before the server starts and every 15 minutes after that ([demo-entrypoint.sh](../../../tools/docker/demo-entrypoint.sh)). The server has one piece of demo code: a [filmed ride](../../../__app_modules/wellness/recording/docs/display.md#the-workout-a-take-leaves-behind) is saved as a workout only here.
- The generator needs the `demo-seed.marker` file, which only this template carries. Without it, nothing is generated and filmed rides are not saved.
- The normal server image does not contain the generator.
- What people wrote, own, plan and like is data: readable files in [content](content). Their dates count from the day the demo runs, such as `2 days ago` or `in 3 days`. The scripts only turn those into real dates and add what has to be worked out, such as heart rates and balances.
- Coins for the current UTC day are added only at start-up. After that they arrive once the day is over, so the generator never writes the coin file the server is using.
- Most activity follows a four-week script that repeats ([script.mjs](../../../tools/config/demo/script.mjs)), so a date always shows the same events. Stories that must be current, such as a returned worksheet, are placed a number of days before today.
- Today fills in as the day goes on. Entries that people add while trying the demo are kept.

To run the generator by hand:

```bash
node tools/config/seed-demo-activity.mjs --data-dir ./data --media-dir ./media
```

Add `--server-running` when a server is using the same data folder. `--now` and `--seed` make a run repeatable, `--areas` limits it to some apps, and `--dry-run` prints counts without writing.

Then start the container and sign in as `olive` after setting a password for that account (see [Starter configuration, step 3](../starter/README.md#3-set-the-administrators-password)).

## Trying School

Open `/app/school`. It asks for a code, which a learner normally reads off a printed agenda. These codes always work, and each opens whatever that learner has next in the subject:

| Subject | Robin Hood | Mickey Mouse | What opens |
|---|---|---|---|
| French | `100004` | `200004` | A five-question quiz on the screen |
| Shakespeare | `100003` | | A five-question quiz on the screen |
| Reading | `100005` | `200005` | The learner's books, to log pages |
| Math | `100001` | `200001` | A worksheet to print |
| Science | `100002` | `200002` | A worksheet to print |

- In a browser you can also click a subject circle next to a learner's name, without a code.
- The codes are in a note to each learner, on the teacher's page and on that day's agenda.
- Four correct answers out of five pass a quiz. Below that, **Try again** starts the lesson's next attempt.
- A learner does one lesson a day in each subject, so after a pass the code says it is done until tomorrow.
- A code can also find nothing to do: Mickey's math waits for a teacher to read one answer, and a finished subject says so.
- No printer is attached. What is printed is kept, and can be opened under Admin, School, Virtual console.
- **My lessons** and **Admin, Lessons** hold lessons people write themselves: a parent's draft, two that students are preparing, and one waiting for review.

The codes are written in [codes.yml](content/school/codes.yml) and the lessons in [lessons.yml](content/school/lessons.yml).

## Adding to it

When a feature gains an example configuration, add it here as `<name>.example.yml` at the path the server reads, with `{{VARIABLE}}` for anything that differs between installs (addresses, time zones, credentials). List each new variable in the table above. Never put real names, addresses, device IDs or credentials in these files: they are public.
