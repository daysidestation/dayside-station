/** Life: plans, daily and weekly check-ins, where time went, and life reviews. */
import fs from 'node:fs';
import path from 'node:path';
import { saveYamlToPathAtomic } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { createHarvestedLifelogAggregator } from '../../../__capabilities/lifelog/server/composition.mjs';
import { YamlLifePlanStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlLifePlanStore.mjs';
import { YamlCeremonyRecordStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlCeremonyRecordStore.mjs';
import { YamlLifeplanMetricsStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlLifeplanMetricsStore.mjs';
import { YamlReviewStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlReviewStore.mjs';
import { DriftService } from '../../../__app_modules/personal/life/server/application/services/DriftService.mjs';
import { CadenceService } from '../../../__app_modules/personal/life/server/domain/services/CadenceService.mjs';
import { LifePlan } from '../../../__app_modules/personal/life/server/domain/entities/LifePlan.mjs';
import { Goal } from '../../../__app_modules/personal/life/server/domain/entities/Goal.mjs';
import { Belief } from '../../../__app_modules/personal/life/server/domain/entities/Belief.mjs';
import { applySave, completeFollowUp, newReview, recordLoad, sealReview } from '../../../__app_modules/personal/life/server/domain/review/reviewRules.mjs';
import { candidatesFromDays, coverageOf } from '../../../__app_modules/personal/life/server/domain/review/reviewCandidates.mjs';
import { bySlice, pickMoments } from '../../../__app_modules/personal/life/server/domain/review/reviewSelection.mjs';
import { SEED_MARK, hexId, isoAt, noLogger, sameContent, writeChanged } from './personal-files.mjs';
import { makeRandom, pick, shiftDate } from './random.mjs';

const CHAIN = ['dream', 'considered', 'ready', 'committed', 'achieved'];

/** A goal walked through its real states. `days` are days before today for each step. */
function goalAt(at, { days, end = 'committed', reasons = [], ...rest }) {
  const goal = new Goal({ ...rest, state: 'dream' });
  const steps = end === 'paused' ? ['considered', 'ready', 'committed', 'paused'] : CHAIN.slice(1, CHAIN.indexOf(end) + 1);
  steps.forEach((state, index) => goal.transition(state, reasons[index] ?? 'Talked it over', `${at(-days[index])}T18:00:00.000Z`));
  return goal;
}

function beliefAt(at, { evidence, ...rest }) {
  const belief = new Belief(rest);
  for (const [type, days, note] of evidence) belief.addEvidence({ type, date: at(-days), note });
  belief.evidence_quality = { sample_size: evidence.length, observation_span: '10 weeks', biases_considered: ['We notice the good weeks more'] };
  return belief;
}

const rule = (id, trigger, action, times, followed, helped) => ({ id, trigger, action, state: 'tested', times_triggered: times, times_followed: followed, times_helped: helped });
const mapping = (rules, extra = {}) => ({
  calendar_rules: Object.entries(rules).map(([calendarName, value]) => ({ match: { calendarName }, value })),
  extractor_overrides: extra,
});
const DAILY = { unit_intention: { enabled: true }, unit_capture: { enabled: true }, cycle_retro: { enabled: true }, phase_review: { enabled: true } };

const PLANS = {
  organizer: (at) => ({
    purpose: { statement: 'Raise curious, kind people in a house where supper is on time more often than not.', adopted: at(-400), last_reviewed: at(-25), review_cadence: 'season', notes: 'Written at the kitchen table. Two versions were lost under a stack of worksheets.', grounded_in: { beliefs: ['small-rhythms'], values: ['family'] } },
    values: [
      { id: 'family', name: 'Family', rank: 1, description: 'Be in the room, and look up when someone talks.', alignment: 'aligned', justified_by: [{ belief: 'small-rhythms' }] },
      { id: 'learning', name: 'Learning', rank: 2, description: 'Everyone here is learning something, parents included.', alignment: 'aligned' },
      { id: 'kindness', name: 'Kindness', rank: 3, description: 'Soup first, questions later.', alignment: 'drifting' },
      { id: 'health', name: 'Health', rank: 4, description: 'Walk before the day starts asking for things.', alignment: 'aligned' },
      { id: 'rest', name: 'Rest', rank: 5, description: 'One hour a week that belongs to nobody else.', alignment: 'reconsidering' },
    ],
    goals: [
      goalAt(at, { id: 'supper-together', name: 'Eat supper together five nights a week', quality: 'steady', why: 'It is the one time everyone tells the truth about their day.', sacrifice: 'Late afternoon errands', deadline: at(45), days: [96, 90, 84], metrics: [{ name: 'Suppers this week', current: 4, target: 5 }], milestones: [{ name: 'Phones live in the basket', completed: true, completed_date: at(-60) }, { name: 'Each child plans one menu', completed: true, completed_date: at(-21) }, { name: 'Four full weeks in a row', completed: false, target_date: at(30) }] }),
      goalAt(at, { id: 'school-year', name: 'Finish the school plan before the term ends', quality: 'prepared', why: 'A planned week leaves room for the interesting detours.', sacrifice: 'Sunday crossword', deadline: at(60), days: [120, 110, 100], metrics: [{ name: 'Weeks planned', current: 11, target: 16 }], milestones: [{ name: 'Geometry units chosen', completed: true, completed_date: at(-70) }, { name: 'Reading list agreed', completed: true, completed_date: at(-40) }, { name: 'Portfolio day', completed: false, target_date: at(6) }] }),
      goalAt(at, { id: 'emergency-fund', name: 'Set aside three months of bills', quality: 'prepared', why: 'Boats need repairs in groups of three.', sacrifice: 'The nicer kettle', deadline: at(200), days: [180, 160, 150], metrics: [{ name: 'Dollars saved', current: 9640, target: 12000 }] }),
      goalAt(at, { id: 'pantry', name: 'Label every shelf in the pantry', quality: 'steady', why: 'Someone keeps filing the honey under H, for "here".', days: [80, 75, 70, 33], end: 'achieved', achieved_date: at(-33), retrospective: 'Done in one rainy weekend. The honey shelf needed a second label, lower down.', milestones: [{ name: 'Top shelves', completed: true, completed_date: at(-50) }, { name: 'Bottom shelves', completed: true, completed_date: at(-33) }] }),
      goalAt(at, { id: 'learn-accordion', name: 'Learn one song on the accordion', quality: 'patient', why: 'It is loud, and it is mine.', days: [60, 40], end: 'considered' }),
    ],
    beliefs: [
      beliefAt(at, { id: 'small-rhythms', if: 'we keep small rhythms', then: 'the big days go better', state: 'confirmed', confidence: 0.7, foundational: true, origin: 'Watching what broke when we skipped them', evidence: [['confirmation', 55, 'Dentist day, and still supper at six'], ['confirmation', 30, 'Recital week held together'], ['disconfirmation', 17, 'Perfect week, everyone cross anyway'], ['confirmation', 5, 'The storm was easier with a plan']] }),
      beliefAt(at, { id: 'read-aloud', if: 'I read aloud every evening', then: 'bedtime takes half as long', state: 'testing', confidence: 0.5, evidence: [['confirmation', 20, 'Two chapters, asleep by eight'], ['disconfirmation', 9, 'Cliffhanger. Nobody slept.']] }),
    ],
    qualities: [
      { id: 'steady', name: 'Steady', description: 'The same person at seven in the morning and seven at night.', principles: ['Begin before I feel ready', 'Lower my voice when the room gets louder'], shadow: 'Turns into stubborn when tired', grounded_in: { beliefs: ['small-rhythms'], values: ['family'] }, rules: [rule('basket', 'the table is set', 'put my phone in the basket', 40, 34, 31), rule('pause', 'two people are shouting', 'count to five before joining in', 22, 12, 10)] },
      { id: 'prepared', name: 'Prepared', description: 'Tomorrow is packed before bed.', principles: ['A list is kinder than a memory'], grounded_in: { beliefs: [], values: ['learning'] }, rules: [rule('sunday-plan', 'it is Sunday after lunch', 'plan the school week', 12, 11, 10)] },
    ],
    life_events: [
      { id: 'boat-race', type: 'family', name: 'Village boat race', status: 'anticipated', impact_type: 'transforms', duration_type: 'temporary', expected_date: at(9), notes: 'One of us is racing. One of us is packing dry socks.' },
      { id: 'guests-arrived', type: 'family', name: 'Guests moved into the spare room', status: 'occurred', impact_type: 'transforms', duration_type: 'temporary', actual_date: at(-65), notes: 'One brought a chess set. One brought songs.' },
    ],
    anti_goals: [{ id: 'always-hurrying', nightmare: 'The children remember me as the person holding the car keys.', motivates_goals: ['supper-together'], warning_signals: ['I say "hurry" before breakfast', 'Three suppers in the car'], proximity: 'distant' }],
    feedback: [
      ['win', 4, 'Everyone stayed at the table long enough to argue about pudding.', ['supper-together']], ['friction', 11, 'Planned the week on Monday instead of Sunday and chased it until Thursday.', ['school-year']],
      ['insight', 19, 'The short walk matters more on the days I have no time for it.', []], ['observation', 34, 'Labels work best at the height of the person who ignores them.', ['pantry']],
    ],
    value_mapping: mapping({ Family: 'family', Teaching: 'learning', Neighbors: 'kindness', Health: 'health', Rest: 'rest' }),
    ceremonies: DAILY,
  }),
  rider: (at) => ({
    purpose: { statement: 'Be strong enough to help, and gentle enough to be asked.', adopted: at(-300), last_reviewed: at(-40), review_cadence: 'season', notes: 'Short, so it fits on the garage wall.', grounded_in: { beliefs: ['greens-first'], values: ['health'] } },
    values: [
      { id: 'family', name: 'Family', rank: 1, description: 'Pancakes, patches and piggyback rides.', alignment: 'drifting' },
      { id: 'health', name: 'Strength', rank: 2, description: 'Legs for the hill, lungs for the wind.', alignment: 'aligned', justified_by: [{ belief: 'greens-first' }] },
      { id: 'craft', name: 'Good work', rank: 3, description: 'A hull either keeps the water out or it does not.', alignment: 'aligned' },
      { id: 'patience', name: 'Patience', rank: 4, description: 'Spinach grows at its own speed.', alignment: 'reconsidering' },
    ],
    goals: [
      goalAt(at, { id: 'four-rides', name: 'Ride four times a week', quality: 'dependable', why: 'I am better company after a hill.', sacrifice: 'The warm half of the morning', deadline: at(35), days: [92, 91, 88], metrics: [{ name: 'Rides this week', current: 3, target: 4 }], milestones: [{ name: 'Three weeks at three rides', completed: true, completed_date: at(-45) }, { name: 'First full week at four', completed: false, target_date: at(5) }] }),
      goalAt(at, { id: 'lighthouse-hill', name: 'Climb Lighthouse Hill without stopping', quality: 'dependable', why: 'The hill has been saying things about me.', days: [85, 80, 76, 12], end: 'achieved', achieved_date: at(-12), retrospective: 'Slow the whole way and it still counts. A squirrel passed me twice.', metrics: [{ name: 'Stops', current: 1, target: 1 }] }),
      goalAt(at, { id: 'spinach-bed', name: 'Grow a week of greens at home', quality: 'patient', why: 'The market cannot keep up with this household.', deadline: at(80), days: [58, 54, 50], metrics: [{ name: 'Bunches picked', current: 9, target: 14 }] }),
      goalAt(at, { id: 'rebuild-dinghy', name: 'Rebuild the old dinghy', quality: 'patient', why: 'It floated once. It can be reminded.', days: [140, 130, 120, 28], end: 'paused', paused_reason: 'Waiting for dry weather and a second pair of hands.', resume_conditions: 'After the village boat race' }),
    ],
    beliefs: [
      beliefAt(at, { id: 'greens-first', if: 'I eat my greens before a ride', then: 'the last mile is easier', state: 'confirmed', confidence: 0.75, foundational: true, evidence: [['confirmation', 48, 'Climbed the hill twice'], ['confirmation', 26, 'Fixed the gate afterward with one hand'], ['confirmation', 12, 'The day of the hill']] }),
      beliefAt(at, { id: 'clothes-out', if: 'my riding clothes are out the night before', then: 'I actually go', state: 'testing', confidence: 0.55, evidence: [['confirmation', 31, 'Out by six'], ['disconfirmation', 8, 'Clothes were out. So was the rain.']] }),
    ],
    qualities: [
      { id: 'dependable', name: 'Dependable', description: 'Says yes slowly and then turns up.', principles: ['Do the small repair now'], grounded_in: { beliefs: [], values: ['craft'] }, rules: [rule('shoes', 'the alarm goes off', 'put both feet in the riding shoes', 36, 27, 25), rule('gate', 'I hear a squeak', 'fetch the oil the same day', 14, 6, 6)] },
      { id: 'patient', name: 'Patient', description: 'Lets the glue dry.', principles: ['Nothing grows because I stare at it'], shadow: 'Muttering', grounded_in: { beliefs: [], values: ['patience'] }, rules: [rule('mutter', 'I start muttering', 'go and water something', 18, 13, 12)] },
    ],
    life_events: [{ id: 'race-day', type: 'health', name: 'Rowing in the village boat race', status: 'anticipated', impact_type: 'transforms', duration_type: 'temporary', expected_date: at(9), notes: 'Seat two. Big breakfast.' }],
    anti_goals: [{ id: 'too-tired', nightmare: 'Too worn out to carry a sleepy child up the stairs.', motivates_goals: ['four-rides'], warning_signals: ['Two weeks without a ride', 'Elevator at the library'], proximity: 'distant' }],
    feedback: [
      ['win', 12, 'The hill. No stops. Told everyone, including the postman.', ['lighthouse-hill']], ['friction', 2, 'Three rides again. The fourth keeps hiding on Saturday.', ['four-rides']],
      ['observation', 23, 'Children help more when they are allowed to hold the wrench.', []],
    ],
    value_mapping: mapping({ Family: 'family', Rides: 'health', Boatyard: 'craft', Garden: 'patience' }),
    ceremonies: DAILY,
  }),
  archer: (at) => ({
    purpose: { statement: 'Aim well, and share what I get.', adopted: at(-80), last_reviewed: at(-15), review_cadence: 'season', notes: 'First plan. Two spelling errors fixed by a guest with a magnifying glass.' },
    values: [
      { id: 'skill', name: 'Skill', rank: 1, description: 'One more round of arrows.', alignment: 'aligned' },
      { id: 'learning', name: 'Learning', rank: 2, description: 'Even geometry, now that it explains arcs.', alignment: 'aligned' },
      { id: 'fairness', name: 'Fairness', rank: 3, description: 'If I have three coins, somebody else needs one.', alignment: 'aligned' },
      { id: 'family', name: 'Family', rank: 4, description: 'Supper, chores and the good chair.', alignment: 'drifting' },
    ],
    goals: [
      goalAt(at, { id: 'thirty-paces', name: 'Hit the middle from thirty paces', quality: 'focused', why: 'Twenty paces is getting friendly.', deadline: at(40), days: [70, 66, 62], metrics: [{ name: 'Middles out of ten', current: 6, target: 8 }] }),
      goalAt(at, { id: 'giving-jar', name: 'Fill the giving jar twice', quality: 'focused', why: 'The food shelf runs low at the end of the month.', deadline: at(25), days: [50, 48, 45], metrics: [{ name: 'Jars given', current: 1, target: 2 }], milestones: [{ name: 'First jar delivered', completed: true, completed_date: at(-18) }] }),
    ],
    beliefs: [beliefAt(at, { id: 'slow-breath', if: 'I breathe out before I let go', then: 'the arrow lands where I looked', state: 'testing', confidence: 0.6, evidence: [['confirmation', 22, 'Five in a row'], ['disconfirmation', 14, 'Hit the hedge. Breathed beautifully.']] })],
    qualities: [{ id: 'focused', name: 'Focused', description: 'One target at a time.', principles: ['Look, breathe, then let go'], rules: [rule('desk-first', 'I pick up the bow', 'check that my essay is done', 20, 11, 9)] }],
    feedback: [['win', 18, 'Carried the full jar to the food shelf. It is heavier than it looks.', ['giving-jar']]],
    value_mapping: mapping({ Archery: 'skill', School: 'learning', Giving: 'fairness', Family: 'family' }),
    ceremonies: { unit_intention: { enabled: true }, cycle_retro: { enabled: true } },
  }),
};

const CHECK_INS = {
  organizer: {
    chance: 1, evening: 0.7,
    intentions: ['Fractions before noon, library after.', 'Pay the bills while the kettle boils.', 'Ask one good question at supper.', 'Fold the laundry the same day it is washed.', 'Walk first. Mail second.', 'Leave the afternoon empty on purpose.'],
    observations: ['Supper ran late and nobody minded.', 'Found three mittens, none related.', 'The lesson went sideways into tide pools. Kept it.', 'Too many errands. Moved two to Thursday.', 'Someone hummed through the whole spelling test.', 'A good, ordinary day.'],
  },
  rider: {
    chance: 0.65, evening: 0.45,
    intentions: ['Hill, then boatyard.', 'Fix the gate. Really this time.', 'Greens at lunch.', 'Teach the tire patch slowly.', 'Home before the soup gets cold.'],
    observations: ['Wind both ways. Unfair.', 'Gate still squeaks.', 'Legs heavy, head clear.', 'Good crew today.', 'Pancakes were mostly round.'],
  },
  archer: {
    chance: 0.4, evening: 0,
    intentions: ['Essay first, bow second.', 'Ten clean arrows.', 'Find the one in the hedge.', 'Count the jar.'], observations: [],
  },
};
const RETROS = [
  ['Four suppers together and one picnic.', 'Start the week on Sunday, before it starts itself.', 'Protect Wednesday afternoon.'],
  ['The early start worked.', 'Fewer errands on one day.', 'One evening with nothing planned.'],
  ['We asked for help before we needed it badly.', 'Say no a day sooner.', 'Finish one thing before opening another.'],
  ['Rain, and still good company.', 'Pack bags the night before.', 'More outside, less list.'],
];

function checkIns(role, { today, seed, timeZone, happened }, plan) {
  const bank = CHECK_INS[role];
  const cadence = new CadenceService({ timezone: timeZone });
  const records = [];
  const push = (type, date, time, level, responses) => {
    const completedAt = isoAt(date, time, timeZone);
    if (happened(completedAt)) records.push({ type, periodId: cadence.resolve(plan.cadence, date)[level].periodId, completedAt, responses, seed: SEED_MARK });
  };
  for (let offset = -89; offset <= 0; offset += 1) {
    const date = shiftDate(today, offset);
    const random = makeRandom(`${seed}:check-in:${role}:${date}`);
    if (random() < bank.chance) push('unit_intention', date, '07:20', 'unit', { intentions: pick(random, bank.intentions), energy: pick(random, ['low', 'medium', 'high']) });
    if (random() < bank.evening) push('unit_capture', date, '20:40', 'unit', { observations: pick(random, bank.observations), mood: pick(random, ['neutral', 'satisfied', 'energized']) });
    const here = cadence.resolve(plan.cadence, date);
    const next = cadence.resolve(plan.cadence, shiftDate(date, 1));
    if (here.cycle.periodId !== next.cycle.periodId) {
      const [wins, improvements, nextFocus] = pick(random, RETROS);
      push('cycle_retro', date, '20:50', 'cycle', { wins, improvements, nextFocus });
    }
    if (here.phase.periodId !== next.phase.periodId && role !== 'archer') {
      push('phase_review', date, '21:00', 'phase', { goalAlignment: 'Two goals moved. One is waiting for weather.', beliefUpdates: 'Small rhythms still hold.', adjustments: 'Keep the plan, shorten the list.' });
    }
  }
  return records;
}

/**
 * One measurement per week, taken by the app's own drift service at the end of that week,
 * or up to yesterday for the week in progress. Weeks already measured are reused.
 */
async function timeSpent({ today, timeZone, username, planStore, plan, aggregator, history }) {
  const cadenceService = new CadenceService({ timezone: timeZone });
  const start = cadenceService.resolve(plan.cadence, today).cycle.startDate.toISOString().slice(0, 10);
  const yesterday = shiftDate(today, -1);
  const snapshots = [];
  for (let week = 12; week >= 0; week -= 1) {
    const last = shiftDate(start, 6 - week * 7);
    const date = last < today ? last : yesterday;
    if (date < shiftDate(last, -6)) continue;
    const measured = history.find((row) => row.date === date && row.seed === SEED_MARK);
    if (measured) { snapshots.push(measured); continue; }
    const clock = { today: () => date, now: () => new Date(isoAt(date, '21:30', timeZone)) };
    await new DriftService({ lifePlanStore: planStore, metricsStore: { saveSnapshot: (_, row) => snapshots.push({ ...row, seed: SEED_MARK }) }, aggregator, cadenceService, clock }).computeAndSave(username);
  }
  return snapshots;
}

const REVIEWS = {
  organizer: [
    { slot: 'spring', stage: 'finished', from: -89, to: -48, sealed: -45, question: 'What made this stretch feel full instead of busy?',
      memory: ['The evenings we read aloud and nobody asked what time it was.', 'I remember being tired on Wednesdays.'],
      evidence: 'More suppers at home than I would have guessed. The busy weeks were errands, not people.', added: ['The power went out and we played cards by lantern.', 'around the second week'],
      decisions: [['keep', 'Read aloud after supper, even for ten minutes.'], ['change', 'Move errands to one afternoon.'], ['release', 'The idea that every shelf must match.']],
      letter: 'You did more than you counted. The full days had people in them. Look for those first.',
      followUp: { saw: 'I kept the errand afternoon most weeks.', affectedDay: 'Wednesdays are calmer.', worthIt: 'yes', worthItNote: 'The list got shorter too.' } },
    { slot: 'guests', stage: 'due', from: -75, to: -40, sealed: -36, question: 'How has the house changed since the guests came?',
      memory: ['Louder at breakfast. Better conversation at supper.'], evidence: 'The calendar shows board games twice as often.', added: ['Someone solved the missing spoon mystery.', ''],
      decisions: [['keep', 'A guest picks the game on Fridays.'], ['remember', 'A full table is why we bought the long one.']], letter: 'Leave the extra chair where it is.' },
    { slot: 'draft', stage: 'draft', from: -30, to: -1, question: 'What do I want more of next month?', memory: ['Slow mornings. There were two, and I can describe both.'] },
  ],
  rider: [{ slot: 'hill', stage: 'finished', from: -88, to: -45, sealed: -42, question: 'What got me up the hill?',
    memory: ['Greens, stubbornness and one very smug squirrel.'], evidence: 'The early rides came in runs. Missing one made it easy to miss two.', added: ['A neighbor cheered from a ladder.', ''],
    decisions: [['keep', 'Clothes out the night before.'], ['change', 'Ride on Saturday before anyone asks for pancakes.']], letter: 'You are stronger on the days you start.',
    followUp: { saw: 'Saturday still gets away from me.', affectedDay: 'Weekday rides stuck.', worthIt: 'yes', worthItNote: '' } }],
};

async function buildReview(spec, { username, storyDay, seed, timeZone, aggregator }) {
  const at = (days, time = '20:15') => isoAt(shiftDate(storyDay, days), time, timeZone);
  const written = spec.sealed ?? -1;
  const period = { start: shiftDate(storyDay, spec.from), end: shiftDate(storyDay, spec.to), zone: timeZone };
  const doc = newReview({ id: hexId(`review:${username}:${spec.slot}`), ownerKey: username, question: spec.question, period, now: at(written, '19:30') });
  applySave(doc, { memory: spec.memory }, { now: at(written, '19:40') });
  const range = await aggregator.aggregateRange(username, period.start, shiftDate(period.end, -1));
  const candidates = candidatesFromDays(range.days);
  const picked = pickMoments({ slices: bySlice(candidates, period), ranks: null, shownSources: [], random: makeRandom(`${seed}:review:${spec.slot}`) });
  recordLoad(doc, {
    shown: picked.map(({ candidate, pickedBy }) => ({ ref: candidate.ref, label: candidate.caption, pickedBy })),
    coverage: coverageOf([...new Set(candidates.map((candidate) => candidate.source))], candidates), load: { ranking: 'fallback' },
  }, { now: at(written, '19:45') });
  if (spec.stage === 'draft') return doc;
  const [text, occurredOn] = spec.added;
  applySave(doc, {
    materials: doc.materials.map((material, index) => ({ ref: material.ref, kept: index % 3 === 2 ? 'no' : 'yes' })),
    evidence: [{ text: spec.evidence, materialRef: doc.materials[0]?.ref }], added: [{ text, occurredOn }],
    decisions: spec.decisions.map(([kind, words]) => ({ kind, text: words })), letter: { text: spec.letter }, cursor: 4,
  }, { now: at(written, '20:05') });
  sealReview(doc, { now: at(written) });
  if (spec.followUp) completeFollowUp(doc, spec.followUp, { now: at(written + 32) });
  return doc;
}

/** Write each review once per story. One a visitor has since changed or deleted stays that way. */
async function saveReviews(specs, context) {
  const { username, storyDay, ledger, dataDir } = context;
  const written = (ledger.facts.reviews ??= {});
  const store = new YamlReviewStore({ basePath: path.join(dataDir, 'users'), ownerKey: username });
  for (const spec of specs) {
    const key = `${username}/${spec.slot}`;
    const last = written[key];
    if (last?.storyDay === storyDay) continue;
    const doc = await buildReview(spec, context);
    const stored = () => store.list().find((row) => row.id === doc.id);
    const existing = stored();
    const untouched = existing ? existing.revision === last?.revision : !last;
    if (untouched && !existing) store.create(doc);
    else if (untouched) {
      store.update(doc.id, existing.revision, (row) => {
        for (const field of Object.keys(row)) delete row[field];
        Object.assign(row, doc);
      });
    }
    written[key] = { storyDay, revision: untouched ? stored().revision : last?.revision ?? null };
  }
}

const PLAN_LISTS = ['goals', 'beliefs', 'values', 'qualities', 'life_events', 'anti_goals'];
const PLAN_FIELDS = ['purpose', 'cadence', 'ceremonies', 'value_mapping'];

/** Our plan, plus whatever a person added, changed or removed. */
function mergePlan(ledger, username, before, plan) {
  const old = before && JSON.parse(JSON.stringify(before));
  const fresh = JSON.parse(JSON.stringify(plan));
  const key = (part) => `${username}/lifeplan/${part}`;
  const merged = { ...fresh, ...old };
  for (const list of PLAN_LISTS) merged[list] = ledger.merge(key(list), old?.[list], fresh[list]);
  merged.feedback = ledger.merge(key('feedback'), old?.feedback, fresh.feedback, (row) => row.content);
  const fields = (source) => source && PLAN_FIELDS.filter((id) => source[id] != null).map((id) => ({ id, value: source[id] }));
  for (const { id, value } of ledger.merge(key('fields'), fields(old), fields(fresh))) merged[id] = value;
  return new LifePlan(merged);
}

export async function seedLife(context) {
  const { data, dataDir, storyDay, timeZone, people, ledger, dryRun } = context;
  const basePath = path.join(dataDir, 'users');
  const at = (days) => shiftDate(storyDay, days);
  const counts = { lifePlans: 0, checkIns: 0, lifeReviews: 0 };
  const planStore = new YamlLifePlanStore({ basePath });
  const recordStore = new YamlCeremonyRecordStore({ basePath });
  const metricsStore = new YamlLifeplanMetricsStore({ basePath });
  for (const [role, build] of Object.entries(PLANS)) {
    const username = people[role];
    if (!username) continue;
    const source = build(at);
    const plan = new LifePlan({ ...source, feedback: source.feedback.map(([type, days, content, related_goals]) => ({ type, date: isoAt(at(-days), '20:00', timeZone), content, related_goals })) });
    const records = checkIns(role, context, plan);
    const reviews = REVIEWS[role] ?? [];
    counts.lifePlans += 1;
    counts.checkIns += records.length;
    counts.lifeReviews += reviews.length;
    if (dryRun) continue;

    const before = planStore.load(username);
    const merged = mergePlan(ledger, username, before, plan);
    if (!before || !sameContent(before, merged)) planStore.save(username, merged);

    const update = (file, rows, generated, idOf, when) => {
      const target = path.join(basePath, username, file);
      const existing = fs.existsSync(target) ? rows : null;
      const next = ledger.merge(`${username}/${file}`, existing, generated, idOf).sort((a, b) => String(a[when]).localeCompare(String(b[when])));
      writeChanged(existing, next, (value) => saveYamlToPathAtomic(target, value, { preserveMode: true }));
    };
    update('ceremony-records.yml', recordStore.getRecords(username), records, (row) => `${row.type}:${row.periodId}`, 'completedAt');
    const aggregator = createHarvestedLifelogAggregator({ dataService: data, logger: noLogger, userTimezone: () => timeZone });
    const history = metricsStore.getHistory(username);
    const snapshots = await timeSpent({ ...context, username, planStore, plan, aggregator, history });
    update('lifeplan-metrics.yml', history, snapshots, (row) => row.timestamp, 'timestamp');
    await saveReviews(reviews, { ...context, username, aggregator });
  }
  return counts;
}
