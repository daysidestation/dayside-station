/**
 * What an enrolled screen may open with nobody signed in.
 *
 * Each area is the app id of a `room.view` grant. `view` needs that grant. `act`
 * also needs `activity.record` for the same area. `:self` stands for the screen's
 * own device id, so a screen can never name another device.
 *
 * Every entry is a reviewed operation. Leave out anything about one person's
 * money (a child's coin bank on the school screen is the one exception), health, life history or messages, and anything that administers the
 * household. __docs/reference/iam/shared-screens.md
 */
import { PERSONAL_TYPES } from './ownedDevice.mjs';

const media = {
  view: [
    'GET /list', 'GET /list/:source{/*splat}', 'GET /queue/:source', 'GET /queue/:source/*splat',
    'GET /play/:source', 'GET /play/:source/*splat', 'GET /play/plex/mpd/:id',
    'GET /display/:source', 'GET /display/:source/*splat', 'GET /info/:source', 'GET /info/:source/*splat',
    'GET /siblings/:source', 'GET /siblings/:source/*splat', 'GET /item/:source{/*splat}',
    'GET /content/:source/image/:id', 'GET /content/:source/info/:id{/:modifiers}', 'GET /content/item/:source{/*splat}',
    'GET /content/playables/:source{/*splat}', 'GET /content/schedule/:source', 'GET /content/manifest/:source{/*splat}',
    'GET /local-content/collection-cover/:adapter/:collection', 'GET /local-content/collection-cover/:adapter/:collection/*splat',
    'GET /local-content/collection-icon/:adapter/:collection', 'GET /local-content/collection/:name', 'GET /local-content/cover{/*splat}',
    'GET /local-content/hymn/:number', 'GET /local-content/poem/*splat', 'GET /local-content/primary/:number',
    'GET /local-content/scripture/*splat', 'GET /local-content/talk/*splat',
    'GET /local/thumbnail{/*splat}', 'GET /local/stream{/*splat}',
    'GET /stream/:contentId{/*splat}', 'GET /stream/ambient/:id', 'GET /stream/readalong/:collection{/*splat}',
    'GET /stream/singalong/:collection/:id',
    'GET /track/chapters/:source{/*splat}', 'GET /track/levels/:source{/*splat}', 'GET /track/lyrics/:source{/*splat}',
    'GET /text/item/:source{/*splat}', 'GET /provenance/:ratingKey', 'GET /provenance/logo/:provider',
    'GET /art/featured', 'GET /art/preset/:key', 'GET /art/ambiance/:profile/featured', 'GET /art/ambiance/:profile/tracks',
    'GET /canvas/current', 'GET /canvas/image/*splat', 'GET /config/player', 'GET /playback-settings', 'GET /livestream/:channel', 'GET /livestream/:channel/listen',
    // A TV shows a live chess game. Playing it stays with `piano`.
    'GET /piano-games/chess/live',
    // The office's TV reads its own queue of game invitations. Answering them stays with `piano`.
    'GET /piano-games/together/screens/:screenId',
  ],
  act: [
    // Asks whether a video that stopped is back.
    // The code is random, works once and was handed to this screen with a cast.
    'GET /prewarm/:token',
    // A document's place: a page number, as a video's place goes through the play log.
    'POST /content/progress/:source{/*splat}',
    'POST /media-source/check','POST /play/log', 'POST /playback/outcomes', 'POST /item/menu-log', 'POST /list/menu-log', 'POST /stream/release'],
};

const home = {
  view: [
    'GET /home/weather', 'GET /home/status', 'GET /home/events',
    'GET /home-automation/weather', 'GET /home-automation/status', 'GET /home-automation/events',
    'GET /household/roster', 'GET /entitlements', 'GET /entropy', 'GET /entropy/:source',
  ],
  act: ['GET /home/keyboard{/:keyboard_id}', 'GET /home-automation/keyboard{/:keyboard_id}',
    'POST /home/ha/script/:scriptId', 'POST /home-automation/ha/script/:scriptId'],
};

const fitness = {
  view: [
    'GET /fitness', 'GET /fitness/emergency', 'GET /fitness/equipment_fan/status', 'GET /fitness/exercises',
    'GET /fitness/exercises/:slug', 'GET /fitness/exercises/taxonomy', 'GET /fitness/governed-content', 'GET /fitness/menu-music',
    'GET /fitness/menu/:id', 'GET /fitness/presence', 'GET /fitness/reflex-ball/board', 'GET /fitness/remote-buttons',
    'GET /fitness/reward-episodes', 'GET /fitness/reward-episodes/:childId/options', 'GET /fitness/show/:id',
    'GET /fitness/show/:id/playable', 'GET /fitness/skyline-glider/courses', 'GET /fitness/skyline-glider/world',
    'GET /fitness/skyline-invaders/levels', 'GET /fitness/skyline-invaders/world', 'GET /fitness/suggestions', 'GET /fitness/workouts',
    'GET /fitness/workouts/:id', 'GET /fitness/workouts/:id/run', 'GET /fitness/zone_led/metrics', 'GET /fitness/zone_led/status',
    'GET /fitness/sessions', 'GET /fitness/sessions/dates', 'GET /fitness/sessions/:sessionId', 'GET /fitness/sessions/episode-history',
    'GET /fitness/resumable', 'GET /fitness/playback-budgets', 'GET /fitness/session_lock/:sessionId',
    'GET /fitness/cycle-races', 'GET /fitness/cycle-races/:raceId', 'GET /fitness/cycle-races/ladder',
    'GET /fitness/cycle-races/rival-pool', 'GET /fitness/cycle-races/personal-bests',
    'GET /earnings/standings', 'GET /earnings/rewards', 'HEAD /earnings/rewards', 'GET /economy/events', 'HEAD /economy/events', 'GET /earnings/workout/:sessionId/paid',
  ],
  act: [
    'POST /fitness/ambience/:id/effect/:effectId', 'POST /fitness/ambience/:id/start', 'POST /fitness/ambience/:id/stop',
    'POST /fitness/dance/accent', 'POST /fitness/dance/bpm', 'POST /fitness/dance/start', 'POST /fitness/dance/stop',
    'POST /fitness/emergency/abort', 'POST /fitness/emergency/commit', 'POST /fitness/emergency/release',
    'POST /fitness/equipment_fan', 'POST /fitness/equipment_fan/reset', 'POST /fitness/garage-human-activity',
    'POST /fitness/garage-speaker/events', 'POST /fitness/reflex-ball/scan-window',
    'POST /fitness/reward-episodes/:childId/claim', 'POST /fitness/reward-episodes/:childId/complete',
    'POST /fitness/reward-episodes/:childId/resume', 'POST /fitness/reward-episodes/:childId/scan',
    'POST /fitness/workouts/run', 'POST /fitness/zone_led', 'POST /fitness/zone_led/reset',
    'POST /fitness/live-session/claim', 'DELETE /fitness/live-session', 'POST /fitness/session_lock', 'DELETE /fitness/session_lock',
    'POST /fitness/save_session', 'POST /fitness/save_screenshot', 'POST /fitness/sessions/:sessionId/end',
    'POST /fitness/sessions/:sessionId/timelapse', 'POST /fitness/sessions/:sessionId/strength', 'POST /fitness/voice_memo', 'POST /fitness/voice_memo/review',
    'POST /fitness/cycle-races', 'POST /fitness/playback-budgets/observe',
    'POST /fitness/reflex-ball/runs', 'POST /fitness/skyline-glider/runs', 'POST /fitness/skyline-invaders/runs',
  ],
};

/**
 * Rooms where a child picks their name and nobody signs in. A picked name must
 * belong to this household (`picksPerson`). Teacher tools, settings, filed
 * report cards and coins stay with a signed-in person.
 */
const piano = {
  view: [
    'GET /piano-games/:gameId/config', 'GET /piano-games/:gameId/ladder', 'GET /piano-games/:gameId/users/:userId/resumable',
    'GET /piano-games/chess/config', 'GET /piano-games/chess/ladder', 'GET /piano-games/chess/live',
    'GET /piano-games/together/lobby', 'GET /piano-games/together/screens/:screenId',
    'GET /piano-games/chess/live/:id', 'GET /piano-games/chess/users/:userId/resumable', 'GET /piano-games/day/current',
    'GET /piano/activity/desk', 'GET /piano/activity/desk/:userId', 'GET /piano/activity/recent', 'GET /piano/bank',
    'GET /piano/bank/*splat', 'GET /piano/bank/catalog', 'GET /piano/bank/search', 'GET /piano/compositions/shared',
    'GET /piano/courses/:courseId/playable', 'GET /piano/courses/progress', 'GET /piano/lessons/:collection',
    'GET /piano/lessons/:collection/:id', 'GET /piano/loop-manifest', 'GET /piano/producer/crate',
    'GET /piano/producer/crate/:id', 'GET /piano/producer/loops', 'GET /piano/producer/loops/:id', 'GET /piano/producer/songs',
    'GET /piano/producer/songs/:id', 'GET /piano/programs', 'GET /piano/programs/:programId', 'GET /piano/sheet-music/learn',
    'GET /piano/room-recordings', 'GET /piano/room-recordings/:id/audio',
    'GET /piano/users', 'GET /piano/users/:userId/attempts', 'GET /piano/users/:userId/board-game-day',
    'GET /piano/users/:userId/compositions', 'GET /piano/users/:userId/compositions/:id',
    'GET /piano/users/:userId/game-budget', 'GET /piano/users/:userId/learning', 'GET /piano/users/:userId/lesson-sittings',
    'GET /piano/users/:userId/piano-challenge-profile', 'GET /piano/users/:userId/practice/:scoreKey',
    'GET /piano/users/:userId/practice/:scoreKey/coach', 'GET /piano/users/:userId/preferences',
    'GET /piano/users/:userId/preset', 'GET /piano/users/:userId/program-assignments', 'GET /piano/users/:userId/progress',
    'GET /piano/users/:userId/studio', 'GET /piano/users/:userId/studio/:id',
    'GET /school/lifecycle/learners/:learnerId/completion', 'GET /school/lifecycle/learners/:learnerId/piano-lesson-gate',
    'GET /school/self-service/learners/:learnerId/next', 'GET /earnings/rewards', 'HEAD /earnings/rewards', 'GET /economy/events', 'HEAD /economy/events', 'GET /approvals/requests/:requestId',
    'GET /state-gates/parent-unlock', 'GET /state-gates/parent-unlock/phone/:requestId', 'GET /starter-library/items',
    'GET /starter-library/items/*splat', 'GET /starter-library/assets/:assetId{/:digest}', 'GET /presentation/catalogs/:packId',
    'GET /presentation/catalogs/:packId/assets/:assetId/image', 'GET /entitlements',
  ],
  act: [
    'POST /device/:self/piano/grant',
    'GET /piano/paired-practice', 'PUT /piano/paired-practice', 'DELETE /piano/paired-practice',
    'POST /piano/paired-practice/result',
    'POST /piano-games/:gameId/dialogue', 'POST /piano-games/:gameId/games', 'POST /piano-games/:gameId/history',
    'POST /piano-games/:gameId/move', 'POST /piano-games/:gameId/progress', 'POST /piano-games/chess/analyze',
    'POST /piano-games/chess/games', 'POST /piano-games/chess/history', 'POST /piano-games/chess/live',
    'POST /piano-games/chess/live/:id/answer',
    'POST /piano-games/together/invitations', 'POST /piano-games/together/invitations/:id/cancel',
    'POST /piano-games/together/invitations/:id/answer', 'POST /piano-games/together/invitations/:id/report',
    'POST /piano-games/chess/live/:id/end', 'POST /piano-games/chess/live/:id/join', 'POST /piano-games/chess/live/:id/leave',
    'POST /piano-games/chess/live/:id/move', 'POST /piano-games/chess/live/:id/presence',
    'POST /piano-games/chess/live/:id/resign', 'POST /piano-games/chess/move', 'POST /piano-games/chess/progress',
    'POST /piano-games/chess/quip', 'POST /piano/mash-notify',
    'POST /piano/room-recordings/:id/pieces/:number', 'POST /piano/room-recordings/:id/finish', 'PATCH /piano/room-recordings/:id',
    'POST /piano/producer/crate', 'DELETE /piano/producer/crate/:id',
    'PATCH /piano/producer/crate/:id', 'POST /piano/producer/loops', 'DELETE /piano/producer/loops/:id',
    'PATCH /piano/producer/loops/:id', 'POST /piano/producer/songs', 'DELETE /piano/producer/songs/:id',
    'PATCH /piano/producer/songs/:id', 'GET /piano/speaker/repair', 'POST /piano/speaker/repair',
    'POST /piano/users/:userId/attempts', 'POST /piano/users/:userId/challenges/prepare',
    'POST /piano/users/:userId/compositions', 'DELETE /piano/users/:userId/compositions/:id',
    'PUT /piano/users/:userId/compositions/:id', 'DELETE /piano/users/:userId/enrollments/:programId',
    'PUT /piano/users/:userId/enrollments/:programId', 'POST /piano/users/:userId/game-budget/credits',
    'POST /piano/users/:userId/game-budget/session', 'POST /piano/users/:userId/game-budget/session/:sessionId/close',
    'POST /piano/users/:userId/game-budget/session/:sessionId/settle', 'PUT /piano/users/:userId/history/:date/:takeId',
    'POST /piano/users/:userId/lesson-legit', 'PUT /piano/users/:userId/pending-checkpoints/:contentId',
    'PUT /piano/users/:userId/piano-challenge-profile', 'PUT /piano/users/:userId/practice/:scoreKey',
    'POST /piano/users/:userId/practice/:scoreKey/coach', 'PUT /piano/users/:userId/preferences',
    'PUT /piano/users/:userId/preset', 'PUT /piano/users/:userId/progress/:collection/:drillId',
    'POST /piano/users/:userId/school-piano-challenges/:descriptorId/completion', 'POST /piano/users/:userId/studio',
    'DELETE /piano/users/:userId/studio/:id', 'PATCH /piano/users/:userId/studio/:id', 'POST /approvals/requests',
    'POST /state-gates/parent-unlock', 'POST /state-gates/parent-unlock/lock', 'POST /state-gates/parent-unlock/phone',
    'POST /state-gates/parent-unlock/renew',
  ],
};

const school = {
  view: [
    'GET /speech/clip',
    'GET /school/banks', 'GET /school/banks/:bankId', 'GET /school/book-scans/pending', 'GET /school/book-scans/pile',
    'GET /school/books/:learnerId/shelf', 'GET /school/card-ladder/intro', 'GET /school/card-ladder/sittings/:sittingId',
    'GET /school/card-ladder/stage', 'GET /school/card-ladder/test/intro', 'GET /school/card-ladder/test/sittings/:sittingId',
    'GET /school/card-ladder/test/words', 'GET /school/card-ladder/words', 'GET /school/catalogs',
    'GET /school/catalogs/:catalogId/subjects/:subjectId/courses/:courseId/units/:unitId/lessons/:lessonId',
    'GET /school/certification', 'GET /school/continuation-code', 'GET /school/debrief/:learnerId/day/:day',
    'GET /school/flashcards', 'GET /school/flashcards/:deckId', 'GET /school/flashcards/:deckId/summary',
    'GET /school/flashcards/assets/*assetId', 'GET /school/flashcards/report', 'GET /school/geography/decks',
    'GET /school/gratitude/:learnerId/day/:day', 'GET /school/guided-lesson/:learnerId/:courseId',
    'GET /school/language-reels/media/:reelId', 'GET /school/language-reels/users/:userId/reels/:reelId',
    'GET /school/language/audio/:corpusId/:seq/:lang', 'GET /school/language/courses', 'GET /school/language/cue/:name',
    'GET /school/language/preview/:corpusId/day', 'GET /school/language/recordings/:userId/:corpusId/:seq',
    'GET /school/language/users/:userId/day', 'GET /school/language/users/:userId/history',
    'GET /school/learner/:learnerId/record', 'GET /school/lesson/:sessionId',
    'GET /school/lifecycle/learners/:learnerId/agenda', 'GET /school/lifecycle/learners/:learnerId/agenda/preview',
    'GET /school/lifecycle/learners/:learnerId/term', 'GET /school/lifecycle/practice-assessments', 'GET /school/materials',
    'GET /school/materials/:materialId/units', 'GET /school/materials/:materialId/works', 'GET /school/periods',
    'GET /school/print/printables', 'GET /school/print/printables/:printableId/preview', 'GET /school/print/quota',
    'GET /school/print/requests', 'GET /school/progress', 'GET /school/progress/insights', 'GET /school/reading/events',
    'GET /school/reading/read-status', 'GET /school/reading/session', 'GET /school/reading/summary', 'GET /school/remediation',
    'GET /school/remediation/:sessionId', 'GET /school/report', 'GET /school/report-card',
    'GET /school/review/learner/:learnerId', 'GET /school/roster', 'GET /school/rubiks-cube/preview',
    'GET /school/rubiks-cube/users/:userId/courses/:courseId',
    'GET /school/rubiks-cube/users/:userId/courses/:courseId/packets/:packetId',
    'GET /school/self-service/curriculum/:courseId/poster.jpg', 'GET /school/self-service/learners/:learnerId/next',
    'GET /school/self-service/preview/:link', 'GET /school/self-service/printer-status',
    'GET /school/self-service/programs/:programId/:instanceId/poster.jpg',
    'GET /school/self-service/programs/:programId/poster.jpg', 'GET /school/sentence-ladder/audio/:corpusId/:seq/:lang',
    'GET /school/sentence-ladder/courses', 'GET /school/sentence-ladder/cue/:name',
    'GET /school/sentence-ladder/preview/:corpusId/day', 'GET /school/sentence-ladder/recordings/:userId/:corpusId/:seq',
    'GET /school/sentence-ladder/users/:userId/day', 'GET /school/sentence-ladder/users/:userId/history',
    'GET /school/status-board/day',
    'GET /school/surfaces/profile', 'GET /school/users/:userId/material-progress', 'GET /school/users/:userId/results',
    'GET /school/word-ladder/intro', 'GET /school/word-ladder/sittings/:sittingId', 'GET /school/word-ladder/stage',
    'GET /school/word-ladder/test/intro', 'GET /school/word-ladder/test/sittings/:sittingId',
    'GET /school/word-ladder/test/words', 'GET /school/word-ladder/words',
    'GET /school/lifecycle/learners/:learnerId/completion', 'GET /school/lifecycle/learners/:learnerId/piano-lesson-gate',
    'GET /earnings/rewards', 'HEAD /earnings/rewards', 'GET /economy/events', 'HEAD /economy/events', 'GET /earnings/preview', 'GET /earnings/preview/:learnerId', 'GET /earnings/rules',
    'GET /state-gates', 'GET /books/resolve', 'GET /books/:isbn13/cover', 'GET /learning/images/:id',
    'GET /learning/images/voice/:id', 'GET /donow/portal/pending-launch', 'GET /household/roster',
  ],
  act: [
    'POST /school/bank/open',
    'POST /school/book-scans/:id/claim', 'POST /school/book-scans/:id/dismiss', 'POST /school/book-scans/open',
    'POST /school/book-scans/pile/:cardId/move', 'POST /school/book-scans/pile/:cardId/remove',
    'POST /school/book-scans/pile/file', 'POST /school/books/:learnerId/shelf',
    'POST /school/books/:learnerId/shelf/:itemId/mode', 'POST /school/books/:learnerId/shelf/:itemId/progress',
    'POST /school/card-ladder/open', 'POST /school/card-ladder/sittings/:sittingId/close',
    'POST /school/card-ladder/sittings/:sittingId/dictation', 'POST /school/card-ladder/sittings/:sittingId/items/:itemId',
    'POST /school/card-ladder/sittings/:sittingId/learn-more', 'POST /school/card-ladder/sittings/:sittingId/menu',
    'POST /school/card-ladder/sittings/:sittingId/practice', 'POST /school/card-ladder/sittings/:sittingId/recordings/:itemId',
    'POST /school/card-ladder/test/open', 'POST /school/card-ladder/test/sittings/:sittingId/close',
    'POST /school/card-ladder/test/sittings/:sittingId/dictation',
    'POST /school/card-ladder/test/sittings/:sittingId/items/:itemId',
    'POST /school/card-ladder/test/sittings/:sittingId/learn-more', 'POST /school/card-ladder/test/sittings/:sittingId/menu',
    'POST /school/card-ladder/test/sittings/:sittingId/practice',
    'POST /school/card-ladder/test/sittings/:sittingId/recordings/:itemId',
    'POST /school/catalogs/:catalogId/subjects/:subjectId/courses/:courseId/units/:unitId/lessons/:lessonId/start',
    'POST /school/debrief/:learnerId/day/:day/answer', 'POST /school/debrief/:learnerId/day/:day/clarify',
    'POST /school/debrief/:learnerId/day/:day/complete', 'POST /school/debrief/:learnerId/day/:day/entry',
    'POST /school/debrief/:learnerId/day/:day/open', 'POST /school/debrief/:learnerId/day/:day/submit',
    'POST /school/debrief/:learnerId/day/:day/take', 'POST /school/flags', 'POST /school/flashcards/:deckId/assessment',
    'POST /school/flashcards/:sessionId/heartbeat', 'POST /school/flashcards/:sessionId/preview',
    'POST /school/flashcards/:sessionId/review', 'POST /school/flashcards/open',
    'POST /school/gratitude/:learnerId/day/:day/draft', 'POST /school/gratitude/:learnerId/day/:day/open',
    'POST /school/gratitude/:learnerId/day/:day/retry', 'POST /school/gratitude/:learnerId/day/:day/submit',
    'POST /school/gratitude/:learnerId/day/:day/take', 'POST /school/guided-lesson/:learnerId/:courseId/actions',
    'POST /school/guided-lesson/:learnerId/:courseId/answer', 'POST /school/guided-lesson/:learnerId/:courseId/close',
    'POST /school/guided-lesson/:learnerId/:courseId/hint', 'POST /school/guided-lesson/:learnerId/:courseId/open',
    'POST /school/language-reels/users/:userId/reels/:reelId/attempts',
    'POST /school/language-reels/users/:userId/reels/:reelId/stages/:stage', 'POST /school/language/users/:userId/day-size',
    'POST /school/language/users/:userId/log', 'PUT /school/language/users/:userId/pacing',
    'POST /school/language/users/:userId/recording', 'POST /school/language/users/:userId/roll',
    'POST /school/language/users/:userId/screen', 'POST /school/language/users/:userId/transcribe',
    'POST /school/learning-probes/interactions', 'POST /school/lesson/:sessionId/answer',
    'POST /school/lesson/:sessionId/ended', 'POST /school/lesson/:sessionId/position',
    'POST /school/lifecycle/practice-assessments/:unitId/print', 'POST /school/lifecycle/practice-assessments/:unitId/review',
    'PUT /school/materials/:materialId/units/:unitId/progress', 'POST /school/print/request',
    'POST /school/progress/reflections', 'POST /school/quiz-requests', 'POST /school/reading/playing',
    'POST /school/reading/progress', 'POST /school/reading/read', 'POST /school/reading/session/ack',
    'POST /school/reading/session/adopt-decline', 'POST /school/reading/session/end',
    'POST /school/remediation/:sessionId/actions', 'POST /school/retake-requests',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/answer',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/demo',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/hint',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/open',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/packets',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/packets/:packetId/verify',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/physical/coach',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/physical/coach/advance',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/physical/import',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/physical/verify',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/restart',
    'POST /school/rubiks-cube/users/:userId/courses/:courseId/turn', 'POST /school/self-service/act',
    'POST /school/self-service/companions/:id/progress', 'POST /school/self-service/learners/:learnerId/print-next',
    'POST /school/self-service/mount-ack', 'POST /school/self-service/resolve',
    'POST /school/sentence-ladder/users/:userId/day-size', 'POST /school/sentence-ladder/users/:userId/log',
    'PUT /school/sentence-ladder/users/:userId/pacing', 'POST /school/sentence-ladder/users/:userId/recording',
    'POST /school/sentence-ladder/users/:userId/roll', 'POST /school/sentence-ladder/users/:userId/screen',
    'POST /school/sentence-ladder/users/:userId/transcribe', 'POST /school/sessions', 'POST /school/sessions/:sessionId/answer',
    'POST /school/sessions/:sessionId/remediation-offer', 'POST /school/word-ladder/open',
    'POST /school/word-ladder/sittings/:sittingId/close', 'POST /school/word-ladder/sittings/:sittingId/dictation',
    'POST /school/word-ladder/sittings/:sittingId/items/:itemId', 'POST /school/word-ladder/sittings/:sittingId/learn-more',
    'POST /school/word-ladder/sittings/:sittingId/menu', 'POST /school/word-ladder/sittings/:sittingId/practice',
    'POST /school/word-ladder/sittings/:sittingId/recordings/:itemId', 'POST /school/word-ladder/test/open',
    'POST /school/word-ladder/test/sittings/:sittingId/close', 'POST /school/word-ladder/test/sittings/:sittingId/dictation',
    'POST /school/word-ladder/test/sittings/:sittingId/items/:itemId',
    'POST /school/word-ladder/test/sittings/:sittingId/learn-more', 'POST /school/word-ladder/test/sittings/:sittingId/menu',
    'POST /school/word-ladder/test/sittings/:sittingId/practice',
    'POST /school/word-ladder/test/sittings/:sittingId/recordings/:itemId', 'POST /donow/portal/launch-ack',
  ],
};

/** Any enrolled screen, whatever its areas: its own controls and the pictures every page uses. */
const own = {
  // The shutdown status says only whether a screen is locked and until when. A screen that
  // cannot read it would miss its own lock.
  view: ['GET /auth/context', 'GET /screens/:screenId', 'GET /device/:self', 'GET /device/:self/screens', 'HEAD /device/:self/screens',
    'GET /device/:self/mix', 'GET /device/:self/volume',
    'GET /device/:self/screen/override', 'GET /shutdown/status', 'GET /static/art/*splat', 'GET /static/entropy/:icon',
    'GET /static/equipment/:id', 'GET /static/img/*splat', 'GET /static/users/:id'],
  // Its own power and picture. Loading something on a screen comes from elsewhere.
  act: ['POST /device/:self/friction-ping', 'PUT /device/:self/mix', 'PUT /device/:self/mix/surface', 'GET /device/:self/volume/:level',
    'GET /device/:self/off', 'GET /device/:self/screen/:state', 'POST /device/:self/screen/override', 'DELETE /device/:self/screen/override',
    'POST /device/:self/session/item-action/:operationId/:action',
    'POST /device/:self/screen/suppress-wake',
    // Its app's own log. The route files it under the paired name, whatever the request says.
    'POST /system/boot-error', 'POST /client-log'],
};

// Console games. Whose progress a screen may open is decided again by
// EmulatorAccessPolicy: a player's own fingerprint, a short while ago. Which
// screens reach the lights is named in effects.yml.
const save = '/emulator/save/:system/:gameId', state = '/emulator/state/:system/:gameId/:slot';
const checkpoint = '/emulator/checkpoint/:system/:gameId';
const emulator = {
  view: [
    'GET /earnings/rewards', 'HEAD /earnings/rewards', 'GET /economy/events', 'HEAD /economy/events',
    'GET /emulator/library', 'GET /emulator/engine/*splat', 'GET /emulator/rom/:system/:gameId', 'GET /emulator/logo/:system',
    'GET /emulator/games/:system/:gameId/start',
    'GET /emulator/art/:system/:gameId/:kind', 'GET /emulator/input/report-decoders', 'GET /arcade-bluetooth/:self',
    // What a tablet installs and copies to play them: public software and settings.
    'GET /emulator/handheld', 'GET /emulator/handheld/files/:runner/:file',
    'GET /emulator/handheld/presentation/:runner', 'GET /emulator/handheld/presentation/:runner/file',
  ],
  act: [
    'GET /emulator/saves/:system/:gameId', 'POST /emulator/effects/:effectId',
    ...['GET', 'PUT', 'DELETE'].flatMap(method => [`${method} ${save}`, `${method} ${state}`]),
    `GET ${checkpoint}`, `PUT ${checkpoint}`,
    ...['/history', '/revision/:revision', '/recovery', '/recovery/revision/:revision'].map(part => `GET ${checkpoint}${part}`),
    ...['/import', '/recover', '/repair', '/reset'].map(part => `POST ${checkpoint}${part}`),
    'POST /arcade-game-sessions/observations', 'POST /arcade-bluetooth/:self/:action', 'POST /arcade-bluetooth/:self/scan/stop',
  ],
};

// A party game's screen is its host: it picks the teams and sees every secret, so
// all of that needs `act`. Looking alone keeps the plain list in roomAccess.
const session = '/gaming/sessions/:sessionId';
const partyGames = {
  view: ['GET /gaming/media/*splat', 'GET /gaming/assets/:packId', 'GET /gaming/assets/:packId/:assetId/image'],
  act: ['GET /gaming/environments/party-games/catalog', 'GET /gaming/environments/party-games/profile',
    'POST /gaming/sessions', `GET ${session}`, `POST ${session}/commands`, `POST ${session}/restart`, `POST ${session}/close`,
    ...['GET', 'PUT', 'DELETE'].map(method => `${method} ${session}/drawing-checkpoint`), `POST ${session}/host-packet/print`],
};

const areas = { media, home, fitness, piano, school, emulator, 'party-games': partyGames };
const picking = new Set(['piano', 'school', 'emulator']);
// Play time is counted for the screen that reports it, and it names itself in the body.
const reportsItself = new Set(['POST /arcade-game-sessions/observations']);
const anyArea = null;

const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The mounted route notation, as an expression over a request path. */
export function matcher(path, screenId = '') {
  let source = '';
  for (const part of path.match(/\{[^}]*\}|:self|:\w+|\*\w+|[^:*{]+/g)) {
    if (part.startsWith('{')) source += part.startsWith('{/*') ? '(?:/.+)?' : '(?:/[^/]+)?';
    else if (part === ':self') source += literal(screenId);
    else if (part === ':userId' || part === ':learnerId') source += '(?<person>[^/]+)';
    else if (part.startsWith(':')) source += '[^/]+';
    else if (part.startsWith('*')) source += '.+';
    else source += literal(part);
  }
  return new RegExp('^' + source + '/?$', 'i');
}

// Only these reviewed display operations may show contextual competition
// results. No display operation grants access to personal progress.
const standingAreas = new Set(['school', 'fitness', 'piano', 'emulator']);
const rows = Object.entries({ ...areas, own }).flatMap(([area, kinds]) => ['view', 'act'].flatMap(kind =>
  kinds[kind].map(entry => {
    const [method, path] = entry.split(' ');
    return Object.freeze({ area: area === 'own' ? anyArea : area, kind, method, path,
      ...(['/earnings/rewards', '/economy/events'].includes(path) && kind === 'view' && standingAreas.has(area) ? { rewardStandings: true } : {}),
      operation: `${method} /api/v1${path.replace(':self', ':deviceId')}`, picksPerson: picking.has(area) });
  })));

/** Every reviewed operation, for the inventory, warning mode and tests. */
export const sharedScreenOperations = () => rows;
// Some operations serve two areas. The first area listed names it, but a chess game or an invitation queue that a TV only shows belongs to `piano`.
const areaByOperation = new Map([...rows].reverse().map(row => [row.operation, row.area ?? 'any']))
  .set('GET /api/v1/piano-games/chess/live', 'piano')
  .set('GET /api/v1/piano-games/together/screens/:screenId', 'piano');
/** The area that would open this operation to an enrolled screen, `any` for every screen, or null. */
export const sharedScreenArea = operation => areaByOperation.get(operation) ?? null;
export const SHARED_SCREEN_AREAS = Object.freeze(Object.keys(areas));

const AREA_ACTIONS = ['room.view', 'activity.record'];

/** The grants for a screen's chosen areas, or null when the choice is not valid. */
export function sharedScreenGrants(screenId, chosen) {
  if (!Array.isArray(chosen) || !chosen.length || new Set(chosen.map(row => row?.id)).size !== chosen.length
      || !chosen.every(row => Object.hasOwn(areas, row?.id ?? '') && typeof row.act === 'boolean')) return null;
  const allow = (name, action, resource) => ({ id: `screen.${name}.${action}`, action, scope: 'resource', effect: 'allow',
    grantee: { kind: 'device', id: screenId }, resource });
  // Every screen reports what it is showing, and only for itself.
  return [...['device.read', 'device.write'].map(action => allow('self', action, { type: 'device', id: screenId })),
    ...chosen.flatMap(({ id, act }) => AREA_ACTIONS.slice(0, act ? 2 : 1).map(action => allow(id, action, { type: 'app', id })))];
}

/**
 * The household's devices that can be paired: what shows pages, without phones and speakers, and somebody's own browser
 * or computer, which signs in as its owner and need not be a screen anything plays on.
 */
export const pairableScreens = config => Object.entries(config?.devices ?? {})
  .filter(([, row]) => ((row?.content_control || row?.fleet === true) && !['phone', 'speaker'].includes(row.type)) || (row?.owner && PERSONAL_TYPES.has(row.type)))
  .map(([id, row]) => ({ id, name: row.label ?? row.name ?? id }));

/** The areas a screen holds, in the form an administrator chooses them. */
export const sharedScreenAreas = grants => SHARED_SCREEN_AREAS.filter(id => holds(grants, 'room.view', id))
  .map(id => ({ id, act: holds(grants, 'activity.record', id) }));

const holds = (grants, action, area) => grants.some(grant => grant.action === action && grant.scope === 'resource'
  && grant.effect !== 'deny' && grant.resource?.type === 'app' && (area ? grant.resource.id === area : Object.hasOwn(areas, grant.resource.id)));

// A screen's own controls need no second grant: being paired with any area is enough.
const permits = (grants, { area, kind }) => holds(grants, 'room.view', area)
  && (kind === 'view' || area === anyArea || holds(grants, 'activity.record', area));

/** Every reviewed operation these grants open, with the area that opens it. For showing, not for deciding a request. */
export const sharedScreenOpens = grants => rows.filter(row => permits(grants, row))
  .map(({ operation, area, kind }) => ({ operation, area, kind }));

// A play that names somebody is a piano lesson of theirs, and finishing one pays coins.
// The screen must then be allowed to act at the piano as well.
const namesPianoPlayer = { 'POST /play/log': 'piano' };

const personFields = ['userId', 'user_id', 'learnerId', 'toLearnerId', 'learner', 'user', 'username'];

/**
 * The reviewed operations this request may be, for this screen's current grants.
 * A path can fit more than one pattern. The dispatcher accepts only the one that
 * Express really selected, and only when it is in this list.
 *
 * Where a person is picked, every name in the path, query and body must pass `isPerson`.
 */
export function sharedScreenMatches({ method, path, screenId, grants, inputs = [], isPerson = () => false }) {
  const given = inputs.flatMap(data => personFields.map(field => data?.[field]))
    .filter(value => value !== undefined && value !== null && value !== '');
  return rows.filter(row => {
    if (row.method !== method || !permits(grants, row)) return false;
    const match = matcher(row.path, screenId).exec(path);
    if (!match) return false;
    if (reportsItself.has(`${row.method} ${row.path}`)
        && inputs.some(data => data?.deviceId !== undefined && data.deviceId !== screenId)) return false;
    const playerArea = given.length ? namesPianoPlayer[`${row.method} ${row.path}`] : undefined;
    if (playerArea) return permits(grants, { area: playerArea, kind: row.kind }) && given.every(isPerson);
    if (!row.picksPerson) return true;
    const inPath = match.groups?.person;
    return [...given, ...(inPath === undefined ? [] : [decoded(inPath)])].every(isPerson);
  });
}

function decoded(text) {
  try { return decodeURIComponent(text); } catch { return null; }
}
