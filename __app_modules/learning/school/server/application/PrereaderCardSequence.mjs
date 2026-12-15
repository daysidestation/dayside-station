/**
 * PrereaderCardSequence — what a pre-reader's card tap at the school desk
 * does next (2026-12-09).
 *
 * A child who cannot read gets nothing from an agenda: it is paper listing
 * work he cannot pick from. So for a learner named in `school.yml
 * prereaders:`, each tap is spoon-fed the NEXT unfinished thing in his plan,
 * and he does not choose the order:
 *
 *   1. desk work that is not done and not already in hand, in plan order:
 *      a printed sheet prints (`sheet`), an on-screen program opens on the
 *      Portal (`screen`);
 *   2. otherwise work that happens somewhere else (story time at the
 *      living-room reader, a piano lesson) is named, with where (`elsewhere`)
 *      — no paper, nothing launched;
 *   3. otherwise work already under way is pointed at again (`waiting`): a
 *      sheet he holds but has not scanned back, printed today and inside the
 *      launcher's reprint cooldown (no reprint: a fresh copy of the page he
 *      is coloring is waste), or gratitude mid-break / awaiting its verdict
 *      (reopening it shows the same screen). A held sheet from an earlier
 *      study day, or past the cooldown, is NOT waited on: it is desk work in
 *      step 1 again (`sheet`, `reprint: true`), and the launcher reprints it.
 *      Waiting on it forever blocked a child for two days (2026-12-10);
 *   4. otherwise the day is done (`done`).
 *
 * "OWED TODAY" IS THE AGENDA'S ANSWER: `programAskedOn` (the entry's schedule,
 * Sunday rest, the household calendar and its day-off keep-lists), minus any
 * parent day bypass. An away day or a bypassed story time is not next.
 *
 * `steps()` answers the whole ranked list, not just the first: a desk item
 * that fails (an unreadable PDF, a busy screen) must not block everything
 * behind it, so the caller tries the next one.
 *
 * Work done somewhere else (a story read at its own reader) is simply skipped
 * once its status says done, so the order of THOSE is the child's.
 *
 * READ ONLY. This only decides; `ResolvePersonalCard` acts on the answer.
 * It never throws: a failure answers `null`, and the tap falls back to the
 * ordinary card behaviour rather than doing nothing.
 *
 * @module applications/school/PrereaderCardSequence
 */
import { programAskedOn } from '../domain/dayOffPolicy.mjs';
import { PRINTED_ACTIVITY_PROGRAM_ID } from '../domain/printedActivity.mjs';

const errText = (err) => (err && err.message) ? err.message : String(err);

export class PrereaderCardSequence {
  #assignments; #launchers; #prereaders; #studyDay; #householdSchedule; #dayOffPolicy; #dayBypasses; #logger;

  /**
   * @param {object} deps
   * @param {{get: (learnerId: string) => Promise<object|null>}} deps.assignments
   * @param {Map<string, object>|(() => Map<string, object>)} deps.launchers
   *   the program-launcher registry (program id -> launcher)
   * @param {string[]|(() => string[])} deps.prereaders `school.yml prereaders:`
   * @param {() => string} deps.studyDay today's study day (YYYY-MM-DD)
   * @param {() => object|null} [deps.householdSchedule] live household calendar
   * @param {() => object|null} [deps.dayOffPolicy] live day-off keep-lists
   * @param {{activeFor: Function}} [deps.dayBypasses] parent "skip today" records
   * @param {object} [deps.logger]
   */
  constructor({
    assignments, launchers, prereaders = [], studyDay,
    householdSchedule = () => null, dayOffPolicy = () => null, dayBypasses = null, logger = console,
  } = {}) {
    if (!assignments || typeof assignments.get !== 'function') throw new Error('PrereaderCardSequence requires assignments');
    if (!launchers) throw new Error('PrereaderCardSequence requires launchers');
    if (typeof studyDay !== 'function') throw new Error('PrereaderCardSequence requires studyDay');
    this.#assignments = assignments;
    this.#launchers = typeof launchers === 'function' ? launchers : () => launchers;
    this.#prereaders = typeof prereaders === 'function' ? prereaders : () => prereaders;
    this.#studyDay = studyDay;
    this.#householdSchedule = householdSchedule;
    this.#dayOffPolicy = dayOffPolicy;
    this.#dayBypasses = dayBypasses;
    this.#logger = logger;
  }

  /** Whether this learner's card runs the sequence instead of printing an agenda. */
  isPrereader(learnerId) {
    try {
      const list = this.#prereaders();
      return Array.isArray(list) && list.includes(learnerId);
    } catch {
      return false;
    }
  }

  /**
   * The ranked steps for this tap: desk work first, then work elsewhere, then
   * work under way, and `{kind: 'done'}` last. Null when the plan cannot be
   * read at all (the caller falls back to the ordinary card).
   *
   * @returns {Promise<null | Array<
   *   {kind: 'sheet', programId: string, corpusId: string, label: string, reprint?: true}
   *   | {kind: 'screen', programId: string, corpusId: string|null, label: string}
   *   | {kind: 'elsewhere', programId: string, label: string, locationHint: string|null}
   *   | {kind: 'waiting', programId: string, corpusId: string|null, label: string, reason: 'sheet-in-hand'|'under-way'}
   *   | {kind: 'done'}>>}
   */
  async steps({ learnerId } = {}) {
    try {
      const assignment = await this.#assignments.get(learnerId);
      const programs = Array.isArray(assignment?.programs) ? assignment.programs : [];
      const day = this.#studyDay();
      const launchers = this.#launchers();
      const desk = [];
      const elsewhere = [];
      const waiting = [];
      for (const entry of programs) {
        const programId = entry?.programId;
        const launcher = programId ? launchers.get(programId) : null;
        if (!launcher || typeof launcher.status !== 'function') continue;
        if (!await this.#owed(day, learnerId, entry)) continue;
        const corpusId = entry.corpusId ?? null;
        const status = await launcher.status({ userId: learnerId, programInstance: corpusId, day });
        // An unreadable status is not "owed": skipping it beats sending a
        // child to work that may already be done.
        if (!status || status.error || status.enrolled === false || status.doneToday) continue;
        const label = entry.title ?? launcher.label ?? programId;
        if (programId === PRINTED_ACTIVITY_PROGRAM_ID && corpusId) {
          const held = typeof launcher.heldSheet === 'function'
            ? await launcher.heldSheet({ userId: learnerId, corpusId })
            : null;
          // A sheet held past the launcher's reprint cooldown, or since an
          // earlier study day, is desk work again: the tap reprints it.
          if (!held) desk.push({ kind: 'sheet', programId, corpusId, label });
          else if (held.reprintDue) desk.push({ kind: 'sheet', programId, corpusId, label, reprint: true });
          else waiting.push({ kind: 'waiting', programId, corpusId, label, reason: 'sheet-in-hand' });
        } else if (launcher.surface === 'portal' && typeof launcher.launch === 'function') {
          if (status.waiting === true) waiting.push({ kind: 'waiting', programId, corpusId, label, reason: 'under-way' });
          else desk.push({ kind: 'screen', programId, corpusId, label });
        } else {
          elsewhere.push({ kind: 'elsewhere', programId, label, locationHint: launcher.locationHint ?? null });
        }
      }
      return [...desk, ...elsewhere, ...waiting, { kind: 'done' }];
    } catch (err) {
      try { this.#logger.error?.('school.card.prereader-next-failed', { learnerId, error: errText(err) }); } catch { /* ignore */ }
      return null;
    }
  }

  /** The agenda's own "asked today", minus a parent's bypass for today. */
  async #owed(day, learnerId, entry) {
    const asked = programAskedOn(day, {
      enrollment: { programId: entry.programId, subject: entry.subject, schedule: entry.schedule ?? null },
      householdSchedule: this.#householdSchedule() ?? null,
      dayOffPolicy: this.#dayOffPolicy() ?? undefined,
    });
    if (!asked) return false;
    if (typeof this.#dayBypasses?.activeFor !== 'function') return true;
    const bypass = await this.#dayBypasses.activeFor({ learnerId, programId: entry.programId, studyDate: day });
    return !bypass;
  }
}

export default PrereaderCardSequence;
