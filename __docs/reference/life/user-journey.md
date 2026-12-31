# Life App — User Journey

## Choosing a starting point

Life opens to **Now** by default. Open **Tools → Customize Life** to choose Journal only, Photos only, Goals only or a combination. At least one page must remain enabled. The first enabled page in navigation order is the landing page. A bookmark to a hidden page opens that landing page. Choose **All features** to restore everything available.

These switches control the interface on this browser. Choices are keyed to the signed-in account and use a local fallback when there is no session. They do not grant access, remove records, disconnect sources, change the coach's context or stop scheduled reminders. Account-only features use the signed-in identity even if another household member is selected in Life.

## Moving within a tab

Choose a section in the left sidebar or use the section picker on smaller screens. Both show the same enabled destinations. A tab with a single destination opens it directly.

- **Now** opens **Today**. **Inbox** and **To-dos** show the full lists of pending decisions. Choose an item to review it or open **Triage** to work through the queue. **In focus** shows today's scheduled goals.
- **Lately** opens **Overview**. Move between **Recent days**, **Photos** and **Reflections** to explore the same 7 or 30 days. Photos appears when viewing your own account. Choose a reflection question to start a review with those dates.
- **Lifelog** opens **Timeline**. In Week, each date shows the kinds of activity recorded that day. The same labels and icons appear in **Recorded days**. **Email**, **To-do list** and **Music log** describe what you did regardless of the connected service. **Project tasks** stays separate from **To-do list** because it also counts newly created tasks.
- **My Story** keeps **Current chapter** and **Volume Zero** at the top. **By time** groups Daily records, Weeklies, Years and Volumes. **By story** groups Memories, Milestones and Threads. Switching collections keeps the current draft in memory.

While records load, each view holds space for its own rows, photos or charts. You can still change the date or filters while Lifelog reads the selected period. If a refresh fails, you can retry while reading the last available results. Switching members or losing access clears those results.

## Finding a feature

| What you want to do | Where to go |
|---|---|
| Decide what needs attention | **Now** at `/life/now` shows pending inbox and to-do decisions and scheduled goals in focus. Open a specific item, start [triage](./triage.md) or run an automatic pass. |
| Look back | **Lately** at `/life/lately` brings together the last 7 or 30 days of records, photos and reflection. Step through earlier periods, open a day or carry the same dates into the timeline or a review. |
| Look up what happened | **Lifelog → Timeline** opens a day or a period through a decade. Each date lists its recorded sources. Open the date to read the details or use **Filters** to narrow the list by category. **Activity** groups summaries by source. **Trends** plots available measures and marks gaps. **Map** shows permitted movement history. **Archive** opens the underlying records by source and date. |
| Write in a journal | **Lifelog → Journal** reads and saves through Journalist. An unsent draft stays in memory while moving between Life pages. |
| Find or curate photos | **Lifelog → Photos** uses the configured Immich source, its permissions and its search limits. Browse by date, albums, people, tags, favorites or video. Picks last until leaving Photos. Download a list of references or explicitly create a household playlist. |
| Write or read a personal history | **My Story** opens the current chapter. Gather records, revisit earlier chapters, add a voice memo and decide what to keep. **Atlas** in Lifelog and Tools follows people, places and themes through the open stories. |
| Revisit what matters | **Self** brings together Portrait, Purpose, Values, Beliefs, Qualities and Patterns. |
| Decide how to act | **Direction** opens Goals. Use [Tracking](./goal-tracking.md) to choose a source, set a target or check in manually, and decide which days to appear in In focus. Alignment shows priorities, cadence, drift and progress. Vision, Projects, Practices, Experiments and Commitments are personal workbooks. Check-ins holds the six guided ceremonies. |
| Work across sections | **Search** looks through enabled pages, recent dates, goals and open writings. **Capture** starts a journal entry or memory and can open the separate Notes app. **Reflect** starts a private review. **Ask** opens the coach. |

My Story and the personal workbooks keep local files and writing in memory for this visit. Download Markdown to keep edits before reloading, leaving Life or switching members. Open the saved files to continue. Life does not scan or sync a personal folder automatically. Plan fields, goals, check-ins, journal entries and reviews use their existing services.

## My Story

Lifelog keeps individual records. My Story turns selected records into a personal account. A check-in and a journal entry might become a daily record. Several days might form a weekly. A thread might join a passage from school to a moment years later.

- **Current chapter** keeps one working draft. Start with a date and choose source material. The day view also points to up to three nearby days with journal entries or multiple sources. The suggestions use the preceding six days of Lifelog summaries locally.
- **Volume Zero** brings together people, main arcs, places, themes, projects, career and trips across chapters. Open a profile, follow it to a chapter, then choose **Back to Volume Zero** to continue with that subject.
- **By time** groups daily records, weeklies, years and volumes. A weekly uses the seven days through the chosen date. A year, volume or thread can draw on open stories and specific dates without fetching a lifetime of records.
- **By story** groups memories, milestones and threads. Open an earlier volume, find a passage and use it in the current chapter. Opening an index leaves its linked files untouched. Choose a folder to make its companion narratives, years and weekly accounts available.
- **Sources** can include Lifelog summaries, individual journal entries, photo references and captions, text from a voice memo, passages and earlier reflections. Personal sources require the matching signed-in profile. Reflections uses completed reviews and the person's own choices. Browsing a story never starts a new ranking or records a review decision.
- **Draft with AI** previews the exact selected labels, dates and text. Sending the preview to the configured provider may incur a charge. Photos contribute text only. Check the result before using it. To work locally, start with excerpts or write in your own words. Recording and playing a voice memo are local. Transcribing the recording sends audio to OpenAI only on request. Download the audio before leaving the view to keep it.
- **Download story** saves Markdown with dates, format, optional reflection, people, places, themes and source references. Excerpts become part of the body only when used in the writing. Downloading leaves the original material in place. Opening an existing file and editing a copy keeps the original available.

Use **Customize Life** to hide individual collections, voice capture or AI drafting. Memories remain available with the core My Story editor. Story formats organize the open files without imposing a folder structure on an autobiography project.

### Volume Zero

A main arc can take different forms in different volumes. For example, tutoring someone at school and mentoring a colleague at work might both belong to an arc called Teaching. Volume Zero gives that arc a home. Each chapter describes its part in the story. Atlas uses the same connections to explore the archive.

Open a folder containing your reference files and chapter indexes, or select them separately. The directory groups subjects from the open files. **Profile** marks subjects with a dedicated account. Choose **Create profile** to describe one, or **New profile** to introduce a new subject. Each profile downloads as undated Markdown with a stable key. Keep the file with the other archive documents.

**Link to current chapter** adds a reference to the working draft, even if you started the draft before opening Volume Zero. The chapter download keeps the subject’s type, key and name. The profile text stays in its own file. Open the two files together to follow the link in either direction. To quote a passage, choose it separately as a source.

Volume Zero and Atlas can be shown or hidden independently. Each uses only the files you open in this visit.

## From a record to a decision

For example, open a Saturday in Lifelog, then start a private reflection on family time. Write what you remember first. Compare it with the calendar and any other records offered. Keep, correct or set aside the evidence. A correction belongs to the review and leaves the original record intact.

You might decide to keep a weekly walk and link an existing family goal. Review stores that reference and your words. Open the goal separately to change its state. Sealing preserves the decision, and the follow-up asks what changed 30 days later. Linking a goal creates no duplicate tasks.

Notes owns its notebooks. Capture and Reflect can open Notes in a separate tab without passing the text of a review. An eligible notebook can supply evidence through the [review source rules](./review.md). Hiding the shortcut only changes navigation.

## Ways in

| Entry point | How it happens |
|-------------|----------------|
| [Interview with Claude or Codex](../../../tools/cli/README.md#life-interviews) | Start with `dscli life context interview`. Read one topic, agree on the answer and save it through the same Life service or local document format. |
| Direct URL `/life` | Opens the first enabled page. A plan is optional. |
| Telegram nudge | A ceremony reminder or coach message with a "Begin" action. The action deep-links into the app. |
| Coach chat `/life/coach` | The household bot refers a life-adjacent question to the coach. |
| Review `/life/review` | Weekly, monthly and yearly reviews of the signed-in person's own days. See [review.md](./review.md). |
| Inbox triage | Open Tools → Triage or the summary on Direction → Alignment. See [triage.md](./triage.md). |
| Weekly Review TV ritual | A separate surface. See [weekly-review.md](./weekly-review.md). |
| In-app notification | `useAppNotifications` renders the `notification` topic as a toast on any surface. |

## Onboarding

Start directly in the chosen tool. For help with a first plan, open Tools → Ask. Purpose, Goals, Values and Beliefs also offer direct editing or creation.

## Daily loop

| Beat | What happens |
|------|--------------|
| Morning intention | A Telegram nudge opens the daily ceremony: active goals and yesterday's capture, one line of intentions, an energy level. |
| Midday glance | `/life/plan/alignment` shows cadence position, the drift gauge, value allocation against declared ranks, goal progress bars and belief confidence chips. |
| Evening capture | A nudge echoes the morning's intentions. The reply is stored as free text and mood. Nothing derives rule outcomes from it yet, so rule counts stay at 0. |
| Coach on demand | `/life/coach` chats with full plan and lifelog context. Working memory persists across threads. The coach can update goals, log feedback and propose transitions. Each proposal needs confirmation. |
| Life events | During a check-in or retro the coach reads the recent calendar. `suggest_life_events` finds candidates (read-only). `add_life_event` records only what the user confirms, with the calendar item's date and summary kept as its signal, so a renamed event is not offered again. Past events only. |

The ceremony never guilt-trips a miss. A blank day stays blank.

## Weekly and longer cycles

The `cycle_retro` nudge opens the weekly retro: goal-by-goal progress, belief evidence collected that week, value drift for the cycle, and rule effectiveness. Rule effectiveness derives from each rule's trigger, follow and help counts through `Rule.effectivenessOf`, and reads `untested` until outcomes exist. Each step asks for a short reaction.

Monthly and seasonal ceremonies run on their own nudges. Beliefs untested for 60 days or more decay toward `dormant`.

The drift moment compares declared value ranks with where time went (Spearman correlation, shown as a gauge).

## Nudges

| Rule | Behavior |
|------|----------|
| Frequency | One nudge per ceremony per period. Completing the ceremony silences it. |
| Sources | Morning and evening ceremony nudges, weekly, monthly and seasonal ceremony nudges (scheduled in production), the coach `CadenceCheck` message, and the drift alert. |
| Drift alert | A nightly drift snapshot triggers it when a threshold is crossed between retros. A small-sample gate suppresses false positives. The alert names the drifting value and the time gap. |
| Routing | Ceremony nudges go to Telegram, push and the app. Drift alerts go to Telegram and the app. Everything else is app-only. |
| After a lapse | The weekly retro nudge keeps firing, so the weekly ritual is the way back in. |

## See also

- [life-domain-architecture.md](./life-domain-architecture.md): the layer map behind every surface named here
- [review.md](./review.md) and [triage.md](./triage.md): private reflection and inbox triage
- [weekly-review.md](./weekly-review.md): the TV ritual that feeds the weekly cycle
