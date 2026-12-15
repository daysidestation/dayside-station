// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { PrereaderCardSequence } from './PrereaderCardSequence.mjs';
import { ResolvePersonalCard } from './usecases/ResolvePersonalCard.mjs';
import { makePrintAgendaHandler } from './workflows/LearnerCardActions.mjs';

const WEEKDAYS = { daysOfWeek: [1, 2, 3, 4, 5] };
const PLAN = [
  { programId: 'story-time', corpusId: null, title: 'Story time', schedule: WEEKDAYS },
  { programId: 'printed-activity', corpusId: 'beeloo:coloring', title: 'Coloring page', schedule: WEEKDAYS },
  { programId: 'gratitude', corpusId: null, title: 'Gratitude' },
];

/**
 * done: finished today; held: sheet in hand (true, or 'stale' for one due a
 * reprint); fail: status error; waiting: under way.
 */
function launchers({ done = [], held = false, fail = [], waiting = [] } = {}) {
  const status = (id) => async () => (fail.includes(id)
    ? { error: true }
    : { error: false, enrolled: true, doneToday: done.includes(id), waiting: waiting.includes(id) });
  const heldSheet = async () => (held ? { issuanceId: 'pa_held', reprintDue: held === 'stale' } : null);
  return new Map([
    ['story-time', { surface: null, locationHint: 'on the living room TV', status: status('story-time') }],
    ['printed-activity', { surface: null, status: status('printed-activity'), heldSheet }],
    ['gratitude', { surface: 'portal', status: status('gratitude'), launch: async () => ({ decision: 'dispatched' }) }],
  ]);
}

function sequence(opts = {}, { plan = PLAN, day = '2026-12-09', schedule = null, bypassed = [] } = {}) {
  return new PrereaderCardSequence({
    assignments: { get: async () => ({ programs: plan }) },
    launchers: launchers(opts),
    prereaders: ['learner_p'],
    studyDay: () => day, // 2026-12-09 is a Wednesday
    householdSchedule: () => schedule,
    dayBypasses: { activeFor: async ({ programId }) => (bypassed.includes(programId) ? { bypassId: 'b1' } : null) },
    logger: { error: vi.fn() },
  });
}
const kinds = (steps) => steps.map((s) => `${s.kind}:${s.programId ?? ''}`);

describe('PrereaderCardSequence.steps', () => {
  it('desk work first in plan order, then elsewhere, then done', async () => {
    expect(kinds(await sequence().steps({ learnerId: 'learner_p' })))
      .toEqual(['sheet:printed-activity', 'screen:gratitude', 'elsewhere:story-time', 'done:']);
  });

  it('with the sheet done, gratitude is next even if story time is not done', async () => {
    expect((await sequence({ done: ['printed-activity'] }).steps({ learnerId: 'learner_p' }))[0])
      .toMatchObject({ kind: 'screen', programId: 'gratitude', label: 'Gratitude' });
  });

  it('a sheet in hand and gratitude mid-break are under way, after elsewhere', async () => {
    expect(kinds(await sequence({ held: true, waiting: ['gratitude'] }).steps({ learnerId: 'learner_p' })))
      .toEqual(['elsewhere:story-time', 'waiting:printed-activity', 'waiting:gratitude', 'done:']);
  });

  it('a sheet in hand last printed on an earlier study day is desk work again: a reprint', async () => {
    const steps = await sequence({ held: 'stale' }).steps({ learnerId: 'learner_p' });
    expect(kinds(steps)).toEqual(['sheet:printed-activity', 'screen:gratitude', 'elsewhere:story-time', 'done:']);
    expect(steps[0]).toEqual({ kind: 'sheet', programId: 'printed-activity', corpusId: 'beeloo:coloring', label: 'Coloring page', reprint: true });
  });

  it('a fresh sheet in hand still waits, with no reprint', async () => {
    const steps = await sequence({ held: true }).steps({ learnerId: 'learner_p' });
    expect(steps.find((s) => s.programId === 'printed-activity')).toEqual({
      kind: 'waiting', programId: 'printed-activity', corpusId: 'beeloo:coloring', label: 'Coloring page', reason: 'sheet-in-hand',
    });
  });

  it('everything done is done; off-schedule, away-day and bypassed work is not owed', async () => {
    expect(kinds(await sequence({ done: ['printed-activity', 'gratitude', 'story-time'] }).steps({ learnerId: 'learner_p' }))).toEqual(['done:']);
    // Saturday: the weekday entries are off schedule; gratitude (daily) is owed.
    expect(kinds(await sequence({}, { day: '2026-12-12' }).steps({ learnerId: 'learner_p' }))).toEqual(['screen:gratitude', 'done:']);
    // An away day asks nothing.
    const away = { except: [{ from: '2026-12-09', to: '2026-12-09', tier: 'away', label: 'Trip' }] };
    expect(kinds(await sequence({}, { schedule: away }).steps({ learnerId: 'learner_p' }))).toEqual(['done:']);
    // A parent bypassed story time today.
    expect(kinds(await sequence({ done: ['printed-activity', 'gratitude'] }, { bypassed: ['story-time'] }).steps({ learnerId: 'learner_p' }))).toEqual(['done:']);
  });

  it('an unreadable status is skipped, and a thrown read answers null', async () => {
    expect((await sequence({ fail: ['printed-activity'] }).steps({ learnerId: 'learner_p' }))[0]).toMatchObject({ kind: 'screen' });
    const broken = new PrereaderCardSequence({
      assignments: { get: async () => { throw new Error('disk'); } }, launchers: launchers(), studyDay: () => '2026-12-09', logger: { error: vi.fn() },
    });
    expect(await broken.steps({ learnerId: 'learner_p' })).toBeNull();
  });

  it('isPrereader reads the configured list', () => {
    const s = sequence();
    expect(s.isPrereader('learner_p')).toBe(true);
    expect(s.isPrereader('learner_r')).toBe(false);
  });
});

const SHEET = { kind: 'sheet', programId: 'printed-activity', corpusId: 'beeloo:coloring', label: 'Coloring page' };
const SCREEN = { kind: 'screen', programId: 'gratitude', corpusId: null, label: 'Gratitude' };
const AWAY = { kind: 'elsewhere', programId: 'story-time', label: 'Story time', locationHint: 'on the living room TV' };
const DONE = { kind: 'done' };

function card({ steps, sheet = { decision: 'dispatched', message: 'Printing your page.' }, screen = { decision: 'dispatched' }, prereader = true }) {
  const agendaPrints = [];
  const launched = [];
  const info = vi.fn();
  const uc = new ResolvePersonalCard({
    buildAgenda: { execute: async () => ({ offers: [], createdSessions: [], document: { id: 'agenda' } }) },
    receipts: { print: async (doc) => { agendaPrints.push(doc.id); return { printed: true }; } },
    cardTapSheets: { picks: async () => [], launch: async (a) => { launched.push(['sheet', a]); if (sheet instanceof Error) throw sheet; return sheet; } },
    prereader: {
      isPrereader: () => prereader,
      steps: async () => steps,
      launchScreen: async (a) => { launched.push(['screen', a]); if (screen instanceof Error) throw screen; return screen; },
    },
    logger: { info, warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
  });
  return { uc, agendaPrints, launched, info };
}

describe('ResolvePersonalCard for a pre-reader', () => {
  it('prints the next sheet and never the agenda', async () => {
    const { uc, agendaPrints, launched, info } = card({ steps: [SHEET, SCREEN, AWAY, DONE] });
    expect(await uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'activity_printed', printed: true });
    expect(launched).toEqual([['sheet', { learnerId: 'learner_p', corpusId: 'beeloo:coloring' }]]);
    expect(agendaPrints).toEqual([]);
    expect(info.mock.calls.find(([e]) => e === 'school.card.prereader-step')[1]).toMatchObject({ learnerId: 'learner_p', step: 'sheet', decision: 'dispatched' });
  });

  it('opens the next program on the screen', async () => {
    const { uc, agendaPrints, launched } = card({ steps: [SCREEN, DONE] });
    expect(await uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'program_opened', programId: 'gratitude', printed: false });
    expect(launched).toEqual([['screen', { learnerId: 'learner_p', programId: 'gratitude', corpusId: null }]]);
    expect(agendaPrints).toEqual([]);
  });

  it('a sheet that will not print is passed over for the next step', async () => {
    const { uc, launched } = card({ steps: [SHEET, SCREEN, DONE], sheet: { decision: 'failed', message: 'PDF unreadable' } });
    expect(await uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'program_opened' });
    expect(launched.map(([k]) => k)).toEqual(['sheet', 'screen']);
  });

  it('a launcher that throws is a failure, not an escape', async () => {
    const { uc } = card({ steps: [SCREEN, AWAY, DONE], screen: new Error('boom') });
    expect(await uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'go_elsewhere', label: 'Story time' });
  });

  it('every desk step failed and nothing elsewhere: the failure, never "All done"', async () => {
    const { uc } = card({ steps: [SCREEN, DONE], screen: { decision: 'denied', message: 'The school screen is busy right now.' } });
    expect(await uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'launch_failed', message: 'The school screen is busy right now.' });
  });

  it('names work somewhere else, work under way, and a finished day, without paper', async () => {
    const away = card({ steps: [AWAY, DONE] });
    expect(await away.uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'go_elsewhere', label: 'Story time', locationHint: 'on the living room TV' });
    const held = card({ steps: [{ kind: 'waiting', programId: 'printed-activity', corpusId: 'c', label: 'Coloring page', reason: 'sheet-in-hand' }, DONE] });
    expect(await held.uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'under_way', message: 'Finish your coloring page, then scan it.' });
    expect(held.launched).toEqual([]);
    const done = card({ steps: [DONE] });
    expect(await done.uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'day_done', printed: false });
    for (const c of [away, held, done]) expect(c.agendaPrints).toEqual([]);
  });

  it('a sheet that just printed says so, not "already have today\'s agenda"', async () => {
    const { uc } = card({ steps: [SHEET, DONE], sheet: { decision: 'failed', code: 'just-printed', message: 'That sheet just printed.' } });
    expect(await uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'under_way', message: 'Your page just printed. Check the printer.' });
  });

  it('a stale sheet in hand reprints through the launcher', async () => {
    const REPRINT = { ...SHEET, reprint: true };
    const { uc, launched, agendaPrints } = card({ steps: [REPRINT, DONE], sheet: { decision: 'dispatched', message: 'Coloring page is printing.' } });
    expect(await uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'activity_printed', printed: true, message: 'Coloring page is printing.' });
    expect(launched).toEqual([['sheet', { learnerId: 'learner_p', corpusId: 'beeloo:coloring' }]]);
    expect(agendaPrints).toEqual([]);
  });

  it('a reprint that fails says so, never "Keep going" or "All done"', async () => {
    const REPRINT = { ...SHEET, reprint: true };
    const { uc } = card({ steps: [REPRINT, DONE], sheet: { decision: 'failed', message: 'The printer did not answer. Try the ticket again.' } });
    expect(await uc.execute({ learnerId: 'learner_p' })).toMatchObject({
      status: 'print_failed', printed: false, message: 'The printer did not answer. Try the ticket again.',
    });
    const thrown = card({ steps: [REPRINT, DONE], sheet: new Error('boom') });
    expect(await thrown.uc.execute({ learnerId: 'learner_p' })).toMatchObject({ status: 'print_failed', printed: false });
  });

  it('falls back to the ordinary card when not a pre-reader or the plan cannot be read', async () => {
    for (const opts of [{ prereader: false, steps: [DONE] }, { steps: null }]) {
      const { uc, agendaPrints } = card(opts);
      expect((await uc.execute({ learnerId: 'learner_p' })).status).toBe('agenda_printed');
      expect(agendaPrints).toEqual(['agenda']);
    }
  });
});

describe('print-agenda handler for a pre-reader tap', () => {
  it('tells the panel what is next when nothing printed or opened', async () => {
    const realtime = { cardNext: vi.fn(), cardPrinted: vi.fn() };
    const handler = makePrintAgendaHandler({
      resolvePersonalCard: { execute: async () => ({ status: 'go_elsewhere', label: 'Story time', locationHint: 'on the living room TV', message: 'm' }) },
      realtime, clock: () => new Date(0), logger: { info() {}, warn() {} },
    });
    await handler({ learnerId: 'learner_p', location: 'schoolroom' });
    expect(realtime.cardNext).toHaveBeenCalledWith(expect.objectContaining({ learnerId: 'learner_p', step: 'go_elsewhere', label: 'Story time', locationHint: 'on the living room TV' }));
    expect(realtime.cardPrinted).not.toHaveBeenCalled();
  });

  it('a program that opened gets no banner; a failed launch is retryable', async () => {
    const realtime = { cardNext: vi.fn() };
    const opened = makePrintAgendaHandler({ resolvePersonalCard: { execute: async () => ({ status: 'program_opened' }) }, realtime, logger: { info() {}, warn() {} } });
    await opened({ learnerId: 'learner_p' });
    expect(realtime.cardNext).not.toHaveBeenCalled();
    const failed = makePrintAgendaHandler({ resolvePersonalCard: { execute: async () => ({ status: 'launch_failed', label: 'Gratitude' }) }, realtime, logger: { info() {}, warn() {} } });
    expect(await failed({ learnerId: 'learner_p' })).toMatchObject({ retryable: true });
    expect(realtime.cardNext).toHaveBeenCalledTimes(1);
  });
});

describe('a pre-reader holding an unscanned sheet from an earlier day (real launcher)', () => {
  const COLORING = {
    programId: 'printed-activity', corpusId: 'beeloo:coloring', subject: 'arts', title: 'Coloring page', target: 1,
    schedule: WEEKDAYS, activity: { platform: 'beeloo', kind: 'coloring', level: 1, paper: 'letter' },
  };
  const OPEN = {
    issuanceId: 'pa_open0001', learnerId: 'learner_p', programId: 'printed-activity', corpusId: 'beeloo:coloring',
    platform: 'beeloo', externalId: 'c-7', title: 'Fox', kind: 'coloring', level: 1,
    issuedAt: '2026-12-10T17:00:00.000Z', issuedStudyDay: '2026-12-10',
    completedAt: null, completedStudyDay: null, completedVia: null, voidedAt: null, lastPrintedAt: '2026-12-10T17:00:00.000Z',
  };

  /** One household: the launcher, sequence and card wired as in composition; `tap(iso)` taps the card at that instant. */
  async function rig({ printPdf = async () => ({ ok: true }), markFails = false, timezone = null, row = {} } = {}) {
    const { PrintedActivityProgramLauncher } = await import('./PrintedActivityProgramLauncher.mjs');
    const rows = [{ ...OPEN, ...row }];
    let now = null;
    const store = {
      listForLearner: async (id) => rows.filter((r) => r.learnerId === id),
      listCompletedForDay: async () => [],
      listIssuedExternalIds: async () => rows.map((r) => r.externalId),
      append: vi.fn(async () => { throw new Error('a reprint must not append'); }),
      void: vi.fn(),
      markPrinted: vi.fn(async (_l, issuanceId, { at }) => {
        if (markFails) throw new Error('EACCES');
        Object.assign(rows.find((r) => r.issuanceId === issuanceId), { lastPrintedAt: at });
      }),
    };
    const printer = { printPdf: vi.fn(printPdf) };
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const clock = () => new Date(now);
    const assignments = { get: async () => ({ programs: [COLORING] }) };
    const launcher = new PrintedActivityProgramLauncher({
      assignments, store, printer, clock, timezone, rng: () => 0, logger: log,
      platforms: new Map([['beeloo', { id: 'beeloo', listActivities: vi.fn(async () => []), getPrintable: vi.fn(async (id) => Buffer.from(`pdf:${id}`)) }]]),
    });
    const seq = new PrereaderCardSequence({
      assignments, launchers: new Map([['printed-activity', launcher]]), prereaders: ['learner_p'],
      studyDay: () => launcher.studyDay(), logger: log,
    });
    const uc = new ResolvePersonalCard({
      buildAgenda: { execute: async () => { throw new Error('a pre-reader never gets an agenda'); } },
      receipts: { print: async () => ({ printed: true }) },
      cardTapSheets: { picks: async () => [], launch: ({ learnerId, corpusId }) => launcher.launch({ userId: learnerId, corpusId }) },
      prereader: { isPrereader: (id) => seq.isPrereader(id), steps: (a) => seq.steps(a), launchScreen: async () => ({ decision: 'failed' }) },
      logger: log,
    });
    const tap = async (iso) => { now = iso; return uc.execute({ learnerId: 'learner_p' }); };
    return { tap, printer, store, log, rows };
  }

  async function tapAt(iso, opts) {
    const r = await rig(opts);
    return { ...r, result: await r.tap(iso) };
  }

  it('the next study day, a tap reprints the held page instead of "Keep going"', async () => {
    const { result, printer, store, log } = await tapAt('2026-12-11T17:00:00.000Z');
    expect(result).toMatchObject({ status: 'activity_printed', printed: true, message: 'Fox is printing.' });
    expect(printer.printPdf).toHaveBeenCalledTimes(1);
    expect(printer.printPdf.mock.calls[0][0]).toEqual(Buffer.from('pdf:c-7'));
    expect(store.append).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith('school.printed-activity.issued', expect.objectContaining({ reprint: true, externalId: 'c-7' }));
  });

  it('the same day, the tap still says keep going and prints nothing: moments later or hours later', async () => {
    // 17:05 is inside the reprint cooldown; 19:00 (two hours on) is long past it.
    for (const at of ['2026-12-10T17:05:00.000Z', '2026-12-10T19:00:00.000Z']) {
      const { result, printer } = await tapAt(at);
      expect(result).toMatchObject({ status: 'under_way', printed: false, message: 'Finish your coloring page, then scan it.' });
      expect(printer.printPdf).not.toHaveBeenCalled();
    }
  });

  it('a reprint the printer refuses is reported as a failed print', async () => {
    const { result } = await tapAt('2026-12-11T17:00:00.000Z', { printPdf: async () => { throw new Error('offline'); } });
    expect(result).toMatchObject({ status: 'print_failed', printed: false, message: 'The printer did not answer. Try the ticket again.' });
  });

  it('in a real timezone, the 4am rollover is the day line: 03:59 waits, 04:01 reprints once', async () => {
    // Pacific (UTC-8): printed 12:31 local on the 10th; the 11th begins at 04:00 local = 12:00Z.
    const r = await rig({
      timezone: 'America/Los_Angeles',
      row: { issuedAt: '2026-12-10T20:31:00.000Z', lastPrintedAt: '2026-12-10T20:31:00.000Z' },
    });
    const keepGoing = { status: 'under_way', message: 'Finish your coloring page, then scan it.' };
    expect(await r.tap('2026-12-11T04:00:00.000Z')).toMatchObject(keepGoing); // 20:00 local, same study day
    expect(await r.tap('2026-12-11T11:59:00.000Z')).toMatchObject(keepGoing); // 03:59 local, still the 10th
    expect(r.printer.printPdf).not.toHaveBeenCalled();
    expect(await r.tap('2026-12-11T12:01:00.000Z')).toMatchObject({ status: 'activity_printed', printed: true }); // 04:01 local, the 11th
    expect(await r.tap('2026-12-11T12:30:00.000Z')).toMatchObject(keepGoing); // reprinted today: waits
    expect(await r.tap('2026-12-12T03:00:00.000Z')).toMatchObject(keepGoing); // 19:00 local, hours later
    expect(r.printer.printPdf).toHaveBeenCalledTimes(1);
  });

  it('a print log that cannot be written still prints a stale sheet at most once', async () => {
    const r = await rig({ markFails: true });
    for (const at of ['2026-12-11T17:00:00.000Z', '2026-12-11T17:00:20.000Z', '2026-12-11T17:00:40.000Z', '2026-12-11T17:01:00.000Z', '2026-12-11T19:00:00.000Z']) {
      await r.tap(at);
    }
    expect(r.store.markPrinted).toHaveBeenCalledTimes(1);
    expect(r.printer.printPdf).toHaveBeenCalledTimes(1);
  });
});
