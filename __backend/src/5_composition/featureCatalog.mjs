/**
 * The apps a household can switch off, and everything each switch covers.
 *
 * This is the only list. The API gate, the scheduler, the browser and the
 * Admin page all read it, so an app is off everywhere or nowhere.
 *
 * - `api`       paths under /api/v1. A deeper path covers only that part.
 * - `pages`     browser paths; everything below them is covered too.
 * - `screenApps` IDs from the frontend app registry (menus, /app/:id).
 * - `admin`     Admin pages that only make sense while the app is on.
 * - `jobs`      scheduled job IDs. News reports name their own; see app.mjs.
 *               Reminders and digests belong here. Upkeep that protects saved
 *               data (retention, payouts) keeps running and is not listed.
 * - `services`  permission groups in the API contracts.
 * - `usedBy`    what else in the house loses something when it is off.
 * - `note`      one more thing to know before switching it off.
 *
 * Every app is on until somebody switches it off, so adding an entry here
 * changes nothing in a running household. Shared services (sign-in, playback,
 * devices, notifications, supervision) are left out on purpose.
 */
const feature = (id, title, group, description, covers) => Object.freeze({
  id, title, group, description,
  api: [], pages: [], screenApps: [], admin: [], jobs: [], services: [], usedBy: [], ...covers,
});

export const FEATURES = Object.freeze([
  feature('school', 'School', 'Learning', 'Lessons, quizzes, worksheets and the teacher console', {
    api: ['school'], pages: ['/school'], screenApps: ['school'], admin: ['/admin/school', '/school/teacher'],
    jobs: ['school-stale-sweep', 'school:teacher-backlog-nudge', 'school:parent-digest', 'school:parent-digest-retry'],
    services: ['school'], usedBy: ['Calculators', 'School book on the piano'],
  }),
  feature('piano', 'Piano', 'Learning', 'Lessons, games and sheet music at the piano', {
    api: ['piano', 'piano-games'], pages: ['/piano'], admin: ['/admin/content/sheet-music'],
    jobs: ['piano-mp3', 'piano-png', 'piano-lesson-expectations', 'jamcorder'], services: ['piano', 'piano-games'], usedBy: ['Chess'],
  }),
  feature('fitness', 'Fitness', 'Health', 'Workouts, heart rate zones and garage games', {
    api: ['fitness'], pages: ['/fitness'], admin: ['/admin/apps/fitness'], services: ['fitness'], usedBy: ['Workout history in Health'],
  }),
  feature('health', 'Health', 'Health', 'Food log, weight, budget and daily health', {
    api: ['health', 'health-dashboard'], pages: ['/health'], services: ['health', 'nutrition'],
    jobs: ['health', 'health:template-curation', 'health:catalog-audit', 'coaching:morning-brief', 'coaching:weekly-digest',
      'health-coach:daily-dashboard', 'health-coach:morning-brief', 'health-coach:weekly-digest'],
    usedBy: ['Fitness summary'],
  }),
  feature('nutribot', 'Food chat', 'Health', 'Logging food by message or photo', {
    api: ['nutribot'], usedBy: ['Quick food entry on the phone'],
  }),
  feature('life', 'Life', 'Personal', 'Goals, plans and reviews', {
    api: ['life'], pages: ['/life'], services: ['life'],
    jobs: ['lifeplan:ceremony-check', 'lifeplan:drift-refresh', 'lifeplan-guide:cadence-check'],
  }),
  feature('triage', 'Triage', 'Personal', 'Sorting incoming tasks and messages', {
    api: ['triage'], jobs: ['triage:pass'], services: ['triage'], usedBy: ['Life'],
  }),
  feature('notes', 'Notes', 'Personal', 'Personal notes', {
    api: ['notes'], pages: ['/notes'], services: ['notes'], usedBy: ['Saving a share as a note'],
  }),
  feature('journalist', 'Journal chat', 'Personal', 'Journaling by message or voice', {
    api: ['journalist'], jobs: ['journalist:morning-debrief'], services: ['journalist'], usedBy: ['Quick journal entry on the phone'],
  }),
  feature('gratitude', 'Gratitude & Hope', 'Personal', 'Family gratitude and hope lists', {
    api: ['gratitude'], screenApps: ['gratitude'], admin: ['/admin/apps/gratitude'], services: ['gratitude'],
    usedBy: ['Family Selector', 'Agenda'],
  }),
  feature('weekly-review', 'Weekly Review', 'Personal', 'The family week in photos and recordings', {
    api: ['weekly-review'], screenApps: ['weekly-review'],
  }),
  feature('calendar', 'Calendar', 'Personal', 'Family calendar and reminders', {
    api: ['calendar'], jobs: ['gcal', 'calendar-reminders'], services: ['calendar'],
  }),
  feature('economy', 'Economy', 'Money', 'Coins, gems, the bank and the market', {
    api: ['economy', 'earnings'], screenApps: ['bank'], admin: ['/admin/economy'], services: ['economy', 'earnings'],
    usedBy: ['School', 'Piano', 'Fitness'],
    note: 'Weekly payouts keep running, so nobody misses coins already earned.',
  }),
  feature('finance', 'Finance', 'Money', 'Budgets, accounts and purchases', {
    api: ['finance'], pages: ['/finance', '/budget', '/finances'], admin: ['/admin/apps/finance', '/admin/apps/shopping'],
    jobs: ['budget', 'buxfer', 'shopping'], services: ['finance'],
  }),
  feature('party-games', 'Party games', 'Games', 'Charades and other group games on the TV', {
    api: ['gaming'], pages: ['/party-games'], screenApps: ['party-games'], admin: ['/admin/content/games'], services: ['gaming', 'party-games'],
  }),
  feature('emulator', 'Emulator', 'Games', 'Classic console games', {
    api: ['emulator'], pages: ['/games/play'], services: ['emulator'], usedBy: ['Fitness', 'Phone and tablet games'],
  }),
  feature('feed', 'Feed', 'Media', 'Headlines and reading', {
    api: ['feed'], pages: ['/feed'], jobs: ['feed-headlines'], services: ['feed'],
  }),
  feature('newsreporter', 'News reports', 'Media', 'Printed and scheduled news reports', {
    api: ['newsreporter'], services: ['newsreporter'], usedBy: ['Feed'],
  }),
  feature('livestream', 'Channels', 'Media', 'Household audio channels', {
    api: ['livestream'], pages: ['/media/channels'], services: ['livestream'],
  }),
  feature('auto', 'Auto', 'Home', 'Vehicle records, trips and fuel', {
    api: ['automotive'], pages: ['/auto'], services: ['automotive'], usedBy: ['The sensor in the car'],
  }),
  feature('camera', 'Cameras', 'Home', 'Live cameras and the recording archive', {
    api: ['camera'], jobs: ['camera-ledger', 'camera-archive'], services: ['camera'], usedBy: ['Home', 'Doorbell view on screens'],
  }),
  feature('homeline', 'Home line', 'Home', 'Video calls, and a computer\'s screen, on the screens at home', {
    api: ['homeline'], pages: ['/connect', '/call', '/share/screen'], screenApps: ['videocall', 'screen-view'], services: ['homeline'],
  }),
  feature('donow', 'Do Now', 'Home', 'Launching the next activity by tag or button', {
    api: ['donow'], services: ['donow'], usedBy: ['School'],
  }),
]);
