/**
 * The pages a screen is checked on after each deploy, by what it shows (`screen_checks` in devices.yml).
 *
 * `has` must be on the page. `answers` are made-up data, with made-up people, for what does not happen every day.
 * `find` runs in a page that is open and answers with an address, or null when the household has no such thing yet.
 */
const START = Date.UTC(2026, 0, 5, 17), GAP_AT = 215_000, GAP = 424_000, TICKS = 432;
const PEOPLE = ['example-a', 'example-b'];
const series = Object.fromEntries(PEOPLE.flatMap((id, n) => [
  [`${id}:hr`, Array.from({ length: TICKS }, (_, i) => 120 + n * 8 + Math.round(12 * Math.sin(i / 9)))],
  [`${id}:zone`, Array.from({ length: TICKS }, (_, i) => (i % 40 > 25 ? 'warm' : 'active'))],
  [`${id}:rings`, Array.from({ length: TICKS }, (_, i) => Math.round(i * (1.1 - n * 0.4)))],
]));
const ride = (id, more) => ({ [`/api/v1/fitness/sessions/${id}`]: {
  id, sessionId: id, startTime: START, endTime: START + 2_155_000, date: '2026-01-05', durationMs: 2_155_000, totalRings: 774,
  participants: Object.fromEntries(PEOPLE.map((person, n) => [person, { displayName: `Example ${n ? 'B' : 'A'}`, measuredDurationMs: 2_100_000 }])),
  timeline: { interval_seconds: 5, tick_count: TICKS, series, events: [] }, ...more } });
const LONG = 'Racing across open country and stunning landscapes. Desert canyons, jungle trails, coastal highways and volcanic terrain. '
  + 'The ultimate festival of speed waits over the next hill, with more roads than anybody could ride in a year. ';

const newest = fits => `fetch('/api/v1/fitness/sessions?since=90d&limit=200').then(answer => answer.json()).then(({ sessions = [] }) => {
  const [found] = sessions.filter(({ sessionId }) => ${fits}).sort((a, b) => b.startTime - a.startTime);
  return found ? '/fitness/home/session-' + found.sessionId : null })`;

export const SCREEN_CHECK_PAGES = Object.freeze({
  fitness: [
    { id: 'home', name: 'Home', path: '/fitness/home', has: '.fitness-momentum__card' },
    { id: 'newest-workout', name: 'Newest workout', find: newest('true'), has: '.session-detail' },
    { id: 'joined-workout', name: 'Newest joined workout', find: newest("String(sessionId).startsWith('group:')"), has: '.session-detail' },
    { id: 'people', name: 'People', path: '/fitness/users' },
    { id: 'bank', name: 'Bank', path: '/fitness/module/bank', has: '.bank-app' },
    { id: 'gap', name: 'Workout with a gap', path: '/fitness/home/session-group:example', has: '.race-chart__gap-label', answers: ride('group:example', {
      isGroup: true, media: null, endTime: START + 2_155_000 + GAP, elapsedMs: 2_155_000 + GAP, activities: [], seams: [{ atMs: GAP_AT, gapMs: GAP }],
      segments: [{ sessionId: 'p1', sourceStartMs: START, offsetMs: 0, durationMs: GAP_AT, gapBeforeMs: 0 },
        { sessionId: 'p2', sourceStartMs: START + GAP_AT + GAP, offsetMs: GAP_AT, durationMs: 1_940_000, gapBeforeMs: GAP }] }) },
    { id: 'long-description', name: 'Long description', path: '/fitness/home/session-example', has: '.session-detail__thumb-desc', answers: ride('example', {
      summary: { voiceMemos: [], media: [{ primary: true, title: 'Workout', showTitle: 'Example Show', contentId: 'plex:1', grandparentId: '1', description: LONG.repeat(3).trim() }] } }) },
  ],
});
