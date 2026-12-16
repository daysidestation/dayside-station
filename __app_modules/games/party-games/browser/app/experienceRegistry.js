import Jeopardy from "../experiences/jeopardy/Jeopardy.jsx";
import ActivityParty from "../experiences/activity-party/ActivityParty.jsx";
import DiceExperience from "../experiences/dice/DiceExperience.jsx";
import SelectorExperience from "../experiences/selector/SelectorExperience.jsx";
import Charades from "../experiences/charades/Charades.jsx";

// Party games' own experience manifest. Executable presenter registration is
// code; authored labels, themes, inputs and renderer configuration come from the
// mounted experience manifests. `shell` is what the shell does differently for
// an experience (see experienceShell.js), so the shell never tests a name.
// `games` lets the shell find an entry before the catalog has loaded (a
// definition id is `<game>:<set>`); `frozenExperiences` are the experience
// versions a frozen launch may mount this presenter for.
export const EXPERIENCE_REGISTRY = {
  'jeopardy-board': { component: Jeopardy, games: ['jeopardy'], shell: { layout: 'board', bindsOwnBuzzers: true, audioChannels: ['clue-media'] } },
  'activity-party-stage': { component: ActivityParty, shell: { layout: 'stage' } },
  'polyhedral-dice': { component: DiceExperience, shell: { layout: 'stage' } },
  'household-selector': { component: SelectorExperience, shell: { layout: 'stage' } },
  'charades-stage': {
    component: Charades,
    games: ['charades'],
    frozenExperiences: ['charades:1'],
    shell: {
      layout: 'stage',
      forceReset: { label: 'Charades' },
      historyPolicy: { legacyStateField: 'charades_history_policy' },
      perParticipantPresentation: {
        label: 'Clues',
        // The list item param whose { id: mode } seeds the lobby's picks.
        itemParam: 'clue_modes',
        modes: [{ id: 'text', label: 'Words' }, { id: 'reader', label: 'Read to me' }, { id: 'image', label: 'Pictures' }],
        default: 'text',
        // The session setup field the picks go in, and the shape's schema.
        setupField: 'charades_presentation',
        schema: 'charades-presentation/v1',
      },
    },
  },
};
