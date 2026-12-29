# Application modules

Browse by purpose, then work inside the application that owns the feature.

| Category | Applications |
| --- | --- |
| [Learning](learning/) | [School](learning/school/), [Piano](learning/piano/), [Study](learning/study/) |
| [Games](games/) | [Arcade](games/arcade/), [Chess](games/chess/), [Emulator](games/emulator/), [Party games](games/party-games/) |
| [Wellness](wellness/) | [Fitness](wellness/fitness/), [Health](wellness/health/), [Nutribot](wellness/nutribot/), [Recording](wellness/recording/docs/display.md) |
| [Media](media/) | [Art](media/art/), [Feed](media/feed/), [Livestream](media/livestream/), [Library](media/media-library/), [NewsReporter](media/newsreporter/) |
| [Household](household/) | [Agenda](household/agenda/), [Auto](household/auto/), [Camera](household/camera/), [Concierge](household/concierge/), [Documents](household/documents/), [DoNow](household/donow/), [Home](household/home/), [HomeBot](household/homebot/), [Home Line](household/homeline/), [Screens](household/screens/), [Share](household/share/), [Showrunner](household/showrunner/), [Supervision](household/supervision/) |
| [Personal](personal/) | [Calendar](personal/calendar/), [Gratitude](personal/gratitude/), [Journalist](personal/journalist/), [Life](personal/life/), [Lifelog](personal/lifelog/), [Notes](personal/notes/), [Triage](personal/triage/), [Weekly review](personal/weekly-review/), [Work](personal/work/) |
| [Money](money/) | [Economy](money/economy/), [Finance](money/finance/) |

Categories organize navigation. Each application retains its own public entries,
implementation, and tests. An owner without a `manifest.yaml` has no launch tile
of its own; its server or browser parts are used by other apps. Its `server/`, `browser/`, `cli/`, `portable/`,
`services/`, and `seeds/` directories are present as needed.

Cross-application imports use declared public entries. Architecture checks enforce
private boundaries and reject dependency cycles, including between applications
in the same category. Reusable behavior belongs in `../__capabilities/`.

See the [contributor map](../__docs/reference/core/project-layout.md) for the
rest of the repository and the shared tooling.
