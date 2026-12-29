export default {
  owner: 'fitness',
  experiences: [
    {
      id: 'fitness', label: 'Fitness', feature: 'fitness', kind: 'station', stationOrder: 1,
      icon: {file: '@tabler/icons-react', exported: 'IconBarbell'},
      description: 'Start a workout.',
      home: '/fitness', routes: [{ path: '/fitness/*' }],
      entry: { file: './browser/kiosk.mjs', exported: 'default' },
      provides: ['workout', 'playback', 'data'],
    },
    {
      id: 'fitness:chart', label: 'Fitness Chart', feature: 'fitness', order: 0,
      launch: {
        key: 'fitness:chart', order: 0, aliases: ['fitness_chart'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'FitnessChart' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:camera', label: 'Camera View', feature: 'fitness', order: 1,
      launch: {
        key: 'fitness:camera', order: 1, aliases: ['camera_view'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'CameraViewApp' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:jumping-jacks', label: 'Jumping Jacks', feature: 'fitness', order: 2,
      launch: {
        key: 'fitness:jumping-jacks', order: 2, aliases: ['jumping_jack_game'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'JumpingJackGame' },
        modes: ['fitness'], requires: ['workout'], optional: [],
      },
    },
    {
      id: 'fitness:showcase', label: 'UX Showcase', feature: 'fitness', order: 3,
      launch: {
        key: 'fitness:showcase', order: 3, aliases: ['component_showcase'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'ComponentShowcase' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:pose-demo', label: 'Pose Demo', feature: 'fitness', order: 4,
      launch: {
        key: 'fitness:pose-demo', order: 4, aliases: ['pose_demo'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'PoseDemo' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:vibration', label: 'Vibration Monitor', feature: 'fitness', order: 5,
      launch: {
        key: 'fitness:vibration', order: 5, aliases: ['vibration_monitor'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'VibrationApp' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:session-browser', label: 'History', feature: 'fitness', order: 6,
      launch: {
        key: 'fitness:session-browser', order: 6, aliases: ['session-browser'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'SessionBrowserApp' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:session', label: 'Fitness Session', feature: 'fitness', order: 7,
      launch: {
        key: 'fitness:session', order: 7, aliases: ['fitness_session'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'FitnessSessionApp' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:cycle-challenge-demo', label: 'Cycle Challenge Demo', feature: 'fitness', order: 8,
      launch: {
        key: 'fitness:cycle-challenge-demo', order: 8, aliases: ['cycle_challenge_demo'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'CycleChallengeDemo' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:cycle-game', label: 'Cycle Game', feature: 'fitness', order: 9,
      launch: {
        key: 'fitness:cycle-game', order: 9, aliases: ['cycle_game'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'CycleGame' },
        modes: ['fitness'], requires: ['workout'], optional: [],
      },
    },
    {
      id: 'fitness:skyline-glider', label: 'Skyline Glider', feature: 'fitness', order: 10,
      launch: {
        key: 'fitness:skyline-glider', order: 10, aliases: ['skyline_glider'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'SkylineGlider' },
        modes: ['fitness'], requires: ['workout'], optional: [],
      },
    },
    {
      id: 'fitness:skyline-invaders', label: 'Skyline Invaders', feature: 'fitness', order: 11,
      launch: {
        key: 'fitness:skyline-invaders', order: 11, aliases: ['skyline_invaders'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'SkylineInvaders' },
        modes: ['fitness'], requires: ['workout'], optional: [],
      },
    },
    {
      id: 'fitness:skyline-invaders-spike', label: 'Skyline Invaders Spike', feature: 'fitness', order: 12,
      launch: {
        key: 'fitness:skyline-invaders-spike', order: 12, aliases: ['skyline_invaders_spike'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'SkylineInvadersSpike' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:reflex-ball', label: 'Reflex Ball', feature: 'fitness', order: 13,
      launch: {
        key: 'fitness:reflex-ball', order: 13, aliases: ['reflex_ball'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'ReflexBall' },
        modes: ['fitness'], requires: ['workout'], optional: [],
      },
    },
    {
      id: 'fitness:dance-party', label: 'Dance Party', feature: 'fitness', order: 14,
      launch: {
        key: 'fitness:dance-party', order: 14, aliases: ['dance_party'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'DancePartyWidget' },
        modes: ['fitness'], requires: ['workout'], optional: [],
      },
    },
    {
      id: 'fitness:fingerprint-manager', label: 'Fingerprints', feature: 'fitness', order: 15,
      launch: {
        key: 'fitness:fingerprint-manager', order: 15, aliases: ['fingerprint_manager'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'FingerprintManager' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:emulator', label: 'Video Games', feature: 'fitness', order: 16,
      launch: {
        key: 'fitness:emulator', order: 16, aliases: ['emulator'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'EmulatorGame' },
        modes: ['fitness'], requires: ['workout'], optional: [],
      },
    },
    {
      id: 'fitness:instruction', label: 'Exercise Library', feature: 'fitness', order: 17,
      launch: {
        key: 'fitness:instruction', order: 17, aliases: ['fitness_instruction'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'FitnessInstruction' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:bank', label: 'Bank', feature: 'fitness', order: 18,
      launch: {
        key: 'fitness:bank', order: 18, aliases: ['bank'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'Bank' },
        modes: ['fitness'], requires: [], optional: [],
      },
    },
    {
      id: 'fitness:sessions', label: 'Sessions', feature: 'fitness', order: 19,
      widget: {
        key: 'fitness:sessions', entry: { file: './browser/index.js', exported: 'FitnessSessionsWidget' },
        requires: [], optional: [], inputs: ['sessions'],
      },
    },
    {
      id: 'fitness:weight', label: 'Weight', feature: 'fitness', order: 20,
      widget: {
        key: 'fitness:weight', entry: { file: './browser/index.js', exported: 'FitnessWeightWidget' },
        requires: [], optional: [], inputs: ['weight'],
      },
    },
    {
      id: 'fitness:nutrition', label: 'Nutrition', feature: 'fitness', order: 21,
      widget: {
        key: 'fitness:nutrition', entry: { file: './browser/index.js', exported: 'FitnessNutritionWidget' },
        requires: [], optional: [], inputs: ['nutrition'],
      },
    },
    {
      id: 'fitness:upnext', label: 'Up Next', feature: 'fitness', order: 22,
      widget: {
        key: 'fitness:upnext', entry: { file: './browser/index.js', exported: 'FitnessUpNextWidget' },
        requires: ['playback'], optional: [], inputs: ['dashboard'],
      },
    },
    {
      id: 'fitness:coach', label: 'Coach', feature: 'fitness', order: 23,
      widget: {
        key: 'fitness:coach', entry: { file: './browser/index.js', exported: 'FitnessCoachWidget' },
        requires: [], optional: [], inputs: ['dashboard', 'nutrition'],
      },
    },
    {
      id: 'fitness:session-detail', label: 'Session Detail', feature: 'fitness', order: 24,
      widget: {
        key: 'fitness:session-detail', entry: { file: './browser/index.js', exported: 'FitnessSessionDetailWidget' },
        requires: [], optional: [], inputs: ['sessions'],
      },
    },
    {
      id: 'fitness:calendar', label: 'Calendar', feature: 'fitness', order: 25,
      widget: {
        key: 'fitness:calendar', entry: { file: './browser/index.js', exported: 'FitnessCalendarWidget' },
        requires: [], optional: [], inputs: ['sessions'],
      },
    },
    {
      id: 'fitness:longitudinal', label: 'Longitudinal', feature: 'fitness', order: 26,
      widget: {
        key: 'fitness:longitudinal', entry: { file: './browser/index.js', exported: 'FitnessLongitudinalWidget' },
        requires: [], optional: [], inputs: ['longitudinal'],
      },
    },
    {
      id: 'fitness:suggestions', label: 'Suggestions', feature: 'fitness', order: 27,
      widget: {
        key: 'fitness:suggestions', entry: { file: './browser/index.js', exported: 'FitnessSuggestionsWidget' },
        requires: [], optional: [], inputs: ['suggestions'],
      },
    },
    {
      id: 'fitness:momentum', label: 'Momentum', feature: 'fitness', order: 28,
      widget: {
        key: 'fitness:momentum', entry: { file: './browser/index.js', exported: 'FitnessMomentumWidget' },
        requires: [], optional: [], inputs: ['sessions', 'standings'],
      },
    },
    {
      id: 'fitness:hardware-manager', label: 'Hardware', feature: 'fitness', order: 29,
      launch: {
        key: 'fitness:hardware-manager', order: 19, aliases: ['hardware_manager'], param: null, appContainer: false,
        entry: { file: './browser/index.js', exported: 'HardwareManager' },
        modes: ['fitness'], requires: [], optional: [],
      },
      widget: {
        key: 'fitness:hardware-manager', entry: { file: './browser/index.js', exported: 'HardwareWidget' },
        requires: [], optional: [], inputs: [],
      },
    },
  ],
  features: [{
    id: 'fitness', title: 'Fitness', group: 'Health', order: 2,
    description: 'Workouts, heart rate zones and garage games',
    api: ['fitness'], admin: ['/admin/apps/fitness'], services: ['fitness'],
    usedBy: ['Workout history in Health'],
  }],
};
