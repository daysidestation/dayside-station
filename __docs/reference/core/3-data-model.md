# Data model

An index of the household's records, by the owner that decides what they mean. Use it to find who may write a record,
what its key covers, and what to do when it is damaged. The linked page holds the full contract.

There is no shared Session, Item or Transaction class. The same word names different records in different owners:

| Word | It means |
|---|---|
| Session | Fitness: a household workout. Playback: one player on one screen. School: a sitting of work. Arcade: a paid game |
| Item | Agenda: an entry in one meeting or series. Content: `source:local-id`. Economy: something for sale |
| Transaction | Finance: money at a bank. Economy: coins or gems with a signed change |
| Guest | A named or unnamed participant in one activity. A guest key is unique in its roster only and never identifies a member |

## Rules for every record

- One owner writes it. Others ask that owner, or read what it publishes.
- A missing file means "none yet". A file that cannot be read, or has the wrong shape, stops the write: it is never
  treated as empty. See the [DDD reference](layers-of-abstraction/ddd-reference.md).
- Household records are keyed by household and ID, in `data/` and in `media/`. Two households can hold the same ID.
- An ordinary `DataService` read returns a stored `false`, `0` or empty text. Its null means missing, unreadable or a
  stored null: `readStrictEntry` tells them apart. `writeAtomic` answers false only when the old document is still there;
  `writeAtomicResult` also says when the new one is in place but could not be flushed to disk.
- Times are stored with their unit in the name or the contract: epoch milliseconds, a UTC instant, or a household day.
- An event tells others to read again. The record stays the truth. See [Business events](business-events.md).

## Records

| Owner and record | Key and scope | Stored as | Published | Keep and repair |
|---|---|---|---|---|
| **Fitness** workout session | 14-digit local start time, per household, also in the media path | YAML per session; frames and their manifest in the household's media folder | `fitness.session.ended`, history API | Kept. Merging and frames: [Fitness architecture](../fitness/fitness-system-architecture.md) |
| **Health** food log | Log ID per person; each food has its own ID | YAML, active and monthly archive; the active record wins | Health and Lifelog reads | Deleted foods leave a marker. [Data pipeline](../health/data-pipeline.md) |
| **Finance** bank transaction | Provider's transaction ID, per household | YAML from the provider | Finance reads | Fetched again from the provider |
| **Finance** memos and pairs | Transaction ID | One YAML map each | Finance reads | Written by hand, so they cannot be fetched again. [Finance](../finance/annotations.md) |
| **Economy** coins and gems | Transaction ID per person | Household journal by day, or per-person ledgers, chosen at startup | `economy.coins-changed` | Never edited; corrected by a new entry. Balances are rebuilt from the journal. [Economy](../economy/economy.md) |
| **Economy** shop and collections | Offer or item ID, per household | YAML | Market reads | Not rebuildable from the journal. [Market](../economy/market.md) |
| **Arcade** time grants | Entry per person and day, signed milliseconds | YAML list per day | Remaining time | A file that cannot be read grants no time |
| **Playback** progress | Content ID within a source namespace | YAML per namespace | Resume and watched state | A damaged namespace refuses writes. [Content progress](../content/content-progress.md) |
| **Media library** screens | Screen ID with aliases | YAML registry | Screen names and rooms | Aliases stay after a move |
| **School** plan and history | Learner, per household | Current plan and a history of changes | `school.assignments.changed` | A change that reached one file is finished from the other. [Planning](../school/planning.md) |
| **School** issued paper and results | Artifact ID | YAML with a hash; receipts keep their PNG | School history | Never rewritten. [Print documents](../school/print-documents.md) |
| **Piano** attempts | Attempt ID per person, by UTC day | YAML | `piano.school-challenge.completed` | A void is a note on the record, which stays |
| **Agenda** command journal | Command ID and position, per series | One JSON record per line, by UTC month | Agenda reads | Read for 30 days to resume work. [Agenda](../household/agenda.md) |
| **Auto** trips | Vehicle, start and trip ID | YAML per trip, with a line in the day log | Day log | The trip file restores a missing day line |
| **Life** plan | Person | YAML | Life reads | [Life architecture](../life/life-domain-architecture.md) |
| **Lifelog** knowledge | Object ID with a revision, per person | YAML snapshots and a ledger | Knowledge reads | Before and after copies finish an interrupted write. [Knowledge](../lifelog/knowledge.md) |
| **Journalist** entries | Message ID with an edit revision, per conversation | YAML | Lifelog reads | A conflicting edit is refused |
| **Work** commands and observations | Provider, account, kind and ID; an occurrence is separate | YAML per person | Work reads | An unclear result stays unclear. [Work](../work/coordination.md) |
| **Location** stays | Half-open UTC range and source key, per person | Saved history; ingest ledger | `location` | Falls back to saved places. [Location](../integrations/location.md) |
| **State Gates** states | Gate and subject, with a revision | Transition history and a current view | `state-gates` | The view is rebuilt from the history. [State Gates](../state-gates/README.md) |
| **Approvals** requests | Request ID, per household | YAML, closed requests removed after 30 days; a separate audit history | `approvals` | [Approvals](../state-gates/approvals.md) |
| **Audio mix** levels | Device ID, or content selector for a trim | YAML | Current mix | An unreadable file is set aside before a person's change is saved. [Audio mix](../audio-mix.md) |
| **Household identity** activity receipts | Activity ID, for the group and for each person | Household store | Personal and group history | [Room activities](../../configuration/room-activities.md) |

People, roles and screens are described in the [identity model](identity-model.md) and the
[access reference](../iam/README.md).
