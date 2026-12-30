import { describe, expect, it } from 'vitest';
import {
  MAX_LOADS, MAX_REVIEWS, ReviewRuleError, addDays, applySave, completeFollowUp, daysBetween, followUpStatus, isReviewId,
  isSafeSegment, keptCounts, localDateIn, newReview, recordLoad, refKey, sealReview, validRef,
} from './reviewRules.mjs';

const NOW = new Date('2026-06-01T18:00:00Z');
const LATER = new Date('2026-06-02T18:00:00Z');
// Sealing at NOW sets the follow-up to 2026-07-01 in the declared zone.
const DUE = new Date('2026-07-01T18:00:00Z');
const PERIOD = { start: '2025-06-01', end: '2026-06-01', zone: 'America/Denver' };
const REF = { context: 'lifelog', source: 'calendar', date: '2025-08-10' };

const draft = () => newReview({
  id: 'r1', ownerKey: 'member', question: 'When did the garden do well?', period: PERIOD, now: NOW,
});
const withMemory = () => applySave(draft(), { memory: ['The tomatoes in August.'] }, { now: NOW });
const shown = () => recordLoad(withMemory(), {
  shown: [{ ref: REF, label: 'Garden club', pickedBy: 'model' }],
  coverage: [{ source: 'calendar', from: '2025-08-10', to: '2025-08-10' }],
  load: { ranking: 'model', model: 'ranker-1' },
}, { now: NOW });
const codeOf = (fn) => {
  try { fn(); } catch (error) { return error instanceof ReviewRuleError ? error.code : `unexpected: ${error.message}`; }
  return 'no error';
};

describe('newReview', () => {
  it('starts a draft at step 1 with revision 1 and empty sections', () => {
    expect(draft()).toEqual({
      id: 'r1', ownerKey: 'member', revision: 1, question: 'When did the garden do well?',
      period: PERIOD, status: 'draft', createdAt: '2026-06-01T18:00:00.000Z', cursor: 1,
      coverage: [], loads: [], materials: [], responses: [], decisions: [],
    });
  });

  it.each([
    ['an empty question', { question: '   ' }],
    ['a question that is too long', { question: 'x'.repeat(501) }],
    ['an end before the start', { period: { ...PERIOD, end: '2025-05-01' } }],
    ['an empty period', { period: { ...PERIOD, end: PERIOD.start } }],
    ['a date that does not exist', { period: { ...PERIOD, start: '2025-02-30' } }],
    ['an unknown zone', { period: { ...PERIOD, zone: 'Nowhere/Place' } }],
    ['a period longer than 1830 days', { period: { ...PERIOD, start: '2019-01-01' } }],
  ])('refuses %s', (_label, over) => {
    expect(codeOf(() => newReview({ id: 'r1', ownerKey: 'member', question: 'A question', period: PERIOD, now: NOW, ...over })))
      .toBe('invalid');
  });
});

describe('applySave on a draft', () => {
  it('saves the cursor and a memory response with its time', () => {
    const doc = applySave(draft(), { cursor: 2, memory: ['The tomatoes in August.'] }, { now: NOW });
    expect(doc.cursor).toBe(2);
    expect(doc.responses).toEqual([
      { basis: 'memory', text: 'The tomatoes in August.', recordedAt: '2026-06-01T18:00:00.000Z' },
    ]);
  });

  it.each([0, 5, 1.5, '2'])('refuses cursor %s', (cursor) => {
    expect(codeOf(() => applySave(draft(), { cursor }, { now: NOW }))).toBe('invalid');
  });

  it('lets the memory response change before any moment is shown', () => {
    const doc = applySave(withMemory(), { memory: ['The beans, in truth.'] }, { now: LATER });
    expect(doc.responses).toEqual([
      { basis: 'memory', text: 'The beans, in truth.', recordedAt: '2026-06-02T18:00:00.000Z' },
    ]);
  });

  it('freezes memory responses once a moment has been shown, while still a draft', () => {
    const doc = shown();
    expect(doc.status).toBe('draft');
    expect(codeOf(() => applySave(doc, { memory: ['A better answer.'] }, { now: LATER }))).toBe('frozen');
    expect(codeOf(() => applySave(doc, { memory: [] }, { now: LATER }))).toBe('frozen');
    expect(codeOf(() => applySave(doc, { memory: ['The tomatoes in August.', 'And more.'] }, { now: LATER }))).toBe('frozen');
  });

  it('accepts an unchanged memory section after a moment has been shown', () => {
    const doc = applySave(shown(), { memory: ['The tomatoes in August.'], cursor: 3 }, { now: LATER });
    expect(doc.cursor).toBe(3);
    expect(doc.responses[0].recordedAt).toBe('2026-06-01T18:00:00.000Z');
  });

  it('lets the question and period change only before a moment is shown', () => {
    const early = applySave(withMemory(), { question: 'When was the garden at its best?' }, { now: LATER });
    expect(early.question).toBe('When was the garden at its best?');
    expect(codeOf(() => applySave(shown(), { question: 'Another question' }, { now: LATER }))).toBe('frozen');
    expect(codeOf(() => applySave(shown(), { period: { ...PERIOD, start: '2025-07-01' } }, { now: LATER }))).toBe('frozen');
    expect(applySave(shown(), { question: 'When did the garden do well?', period: PERIOD }, { now: LATER }).question)
      .toBe('When did the garden do well?');
  });

  it('refuses evidence, added moments and material rulings before a memory response exists', () => {
    for (const patch of [{ evidence: [] }, { added: [] }, { materials: [] }]) {
      expect(codeOf(() => applySave(draft(), patch, { now: NOW }))).toBe('baseline_required');
    }
  });

  it('records keep, drop and a correction on the material and leaves how it was picked alone', () => {
    const doc = applySave(shown(), { materials: [{ ref: REF, kept: 'yes', correction: 'It was the Saturday meeting.' }] }, { now: LATER });
    expect(doc.materials[0]).toEqual({
      ref: REF, label: 'Garden club', shownAt: '2026-06-01T18:00:00.000Z', pickedBy: 'model',
      kept: 'yes', correction: 'It was the Saturday meeting.',
    });
    applySave(doc, { materials: [{ ref: REF, kept: 'no', correction: '' }] }, { now: LATER });
    expect(doc.materials[0].kept).toBe('no');
    expect(doc.materials[0]).not.toHaveProperty('correction');
    expect(doc.materials[0].pickedBy).toBe('model');
  });

  it('refuses a ruling on a moment that was never shown, and an unknown kept value', () => {
    const other = { context: 'lifelog', source: 'calendar', date: '2025-09-01' };
    expect(codeOf(() => applySave(shown(), { materials: [{ ref: other, kept: 'yes' }] }, { now: LATER }))).toBe('invalid');
    expect(codeOf(() => applySave(shown(), { materials: [{ ref: REF, kept: 'maybe' }] }, { now: LATER }))).toBe('invalid');
  });

  it('saves what mattered as evidence and a supplied memory as added', () => {
    const doc = applySave(shown(), {
      evidence: [{ text: 'The club mattered more than the harvest.', materialRef: REF }],
      added: [{ text: 'The day the fence went up.', occurredOn: 'about early May' }],
    }, { now: LATER });
    expect(doc.responses.map((r) => r.basis)).toEqual(['memory', 'evidence', 'added']);
    expect(doc.responses[1]).toEqual({
      basis: 'evidence', text: 'The club mattered more than the harvest.', recordedAt: '2026-06-02T18:00:00.000Z', materialRef: REF,
    });
    expect(doc.responses[2]).toEqual({
      basis: 'added', text: 'The day the fence went up.', recordedAt: '2026-06-02T18:00:00.000Z', occurredOn: 'about early May',
    });
  });

  it('refuses evidence that points at a moment the review does not hold', () => {
    const other = { context: 'notes', date: '2025-09-01', key: 'abc' };
    expect(codeOf(() => applySave(shown(), { evidence: [{ text: 'x', materialRef: other }] }, { now: LATER }))).toBe('invalid');
  });

  it('keeps the time of an entry that did not change', () => {
    const doc = applySave(shown(), { decisions: [{ kind: 'keep', text: 'Keep the Saturday meetings.' }] }, { now: NOW });
    applySave(doc, { decisions: [{ kind: 'keep', text: 'Keep the Saturday meetings.' }, { kind: 'release', text: 'Stop growing squash.' }] }, { now: LATER });
    expect(doc.decisions.map((d) => d.recordedAt)).toEqual(['2026-06-01T18:00:00.000Z', '2026-06-02T18:00:00.000Z']);
  });

  it('links a goal by id only, keeps unchanged decisions and removes the link on replacement', () => {
    const decision = { kind: 'change', text: 'Meet earlier.' };
    const linked = { ...decision, goalId: 'garden-club-2' };
    const doc = applySave(shown(), { decisions: [decision] }, { now: NOW });
    applySave(doc, { decisions: [{ ...linked, goalName: 'Do not copy this' }] }, { now: LATER });
    expect(doc.decisions).toEqual([{ ...linked, recordedAt: LATER.toISOString() }]);
    const stored = doc.decisions[0];
    applySave(doc, { decisions: [linked] }, { now: DUE });
    expect(doc.decisions[0]).toBe(stored);
    applySave(doc, { cursor: 4 }, { now: DUE });
    expect(doc.decisions[0].goalId).toBe(linked.goalId);
    applySave(doc, { decisions: [decision] }, { now: DUE });
    expect(doc.decisions).toEqual([{ ...decision, recordedAt: DUE.toISOString() }]);
  });

  it.each([null, 123, '', '../garden', 'a/b', 'garden?user=b', 'a'.repeat(121)])('refuses invalid goal id %s', (goalId) => {
    const decisions = [{ kind: 'keep', text: 'Meet weekly.', goalId }];
    expect(codeOf(() => applySave(shown(), { decisions }, { now: NOW }))).toBe('invalid');
  });

  it('accepts zero decisions and refuses an unknown kind', () => {
    expect(applySave(shown(), { decisions: [] }, { now: LATER }).decisions).toEqual([]);
    expect(codeOf(() => applySave(shown(), { decisions: [{ kind: 'postpone', text: 'x' }] }, { now: LATER }))).toBe('invalid');
  });

  it('sets, changes and removes the letter', () => {
    const doc = applySave(withMemory(), { letter: { text: 'Dear me in a month.' } }, { now: NOW });
    expect(doc.letter).toEqual({ text: 'Dear me in a month.', writtenAt: '2026-06-01T18:00:00.000Z' });
    applySave(doc, { letter: { text: 'Dear me in a month.' } }, { now: LATER });
    expect(doc.letter.writtenAt).toBe('2026-06-01T18:00:00.000Z');
    applySave(doc, { letter: null }, { now: LATER });
    expect(doc).not.toHaveProperty('letter');
  });

  it('keeps keys it does not know', () => {
    const doc = shown();
    doc.x_future = { a: 1 };
    doc.materials[0].x_note = 'kept';
    doc.responses[0].x_tag = 'kept';
    applySave(doc, { cursor: 3, memory: ['The tomatoes in August.'], materials: [{ ref: REF, kept: 'yes' }] }, { now: LATER });
    expect(doc.x_future).toEqual({ a: 1 });
    expect(doc.materials[0].x_note).toBe('kept');
    expect(doc.responses[0].x_tag).toBe('kept');
  });
});

describe('recordLoad', () => {
  it('is refused until a memory response is saved', () => {
    expect(codeOf(() => recordLoad(draft(), { shown: [], coverage: [], load: { ranking: 'fallback' } }, { now: NOW })))
      .toBe('baseline_required');
  });

  it('adds each shown moment once with kept unset, sets coverage, records the load and moves to step 2', () => {
    const doc = shown();
    expect(doc.materials).toEqual([
      { ref: REF, label: 'Garden club', shownAt: '2026-06-01T18:00:00.000Z', pickedBy: 'model', kept: 'unset' },
    ]);
    expect(doc.coverage).toEqual([{ source: 'calendar', from: '2025-08-10', to: '2025-08-10' }]);
    expect(doc.loads).toEqual([{ at: '2026-06-01T18:00:00.000Z', ranking: 'model', model: 'ranker-1' }]);
    expect(doc.cursor).toBe(2);
    recordLoad(doc, { shown: [{ ref: REF, label: 'Changed label', pickedBy: 'spread' }], coverage: [], load: { ranking: 'fallback', model: 'ignored' } }, { now: LATER });
    expect(doc.materials).toHaveLength(1);
    expect(doc.materials[0].label).toBe('Garden club');
    expect(doc.materials[0].pickedBy).toBe('model');
    expect(doc.loads[1]).toEqual({ at: '2026-06-02T18:00:00.000Z', ranking: 'fallback' });
  });

  it('cuts a label to 120 characters', () => {
    const doc = recordLoad(withMemory(), { shown: [{ ref: REF, label: 'x'.repeat(300), pickedBy: 'spread' }], coverage: [], load: { ranking: 'fallback' } }, { now: NOW });
    expect(doc.materials[0].label).toHaveLength(120);
  });
});

describe('sealReview', () => {
  it('needs a memory response', () => {
    expect(codeOf(() => sealReview(draft(), { now: NOW }))).toBe('baseline_required');
  });

  it('seals with zero kept moments and zero decisions, and sets the follow-up 30 days out', () => {
    const doc = sealReview(withMemory(), { now: NOW });
    expect(doc.status).toBe('sealed');
    expect(doc.sealedAt).toBe('2026-06-01T18:00:00.000Z');
    expect(doc.followUp).toEqual({ dueOn: '2026-07-01' });
  });

  it('dates the follow-up in the declared zone', () => {
    // 03:30 UTC on 2 June is still 1 June in Denver.
    const doc = sealReview(withMemory(), { now: new Date('2026-06-02T03:30:00Z') });
    expect(doc.followUp.dueOn).toBe('2026-07-01');
  });

  it('refuses every save, load and second seal afterwards', () => {
    const doc = sealReview(shown(), { now: NOW });
    expect(codeOf(() => applySave(doc, { cursor: 2 }, { now: LATER }))).toBe('sealed');
    expect(codeOf(() => applySave(doc, { letter: { text: 'late' } }, { now: LATER }))).toBe('sealed');
    expect(codeOf(() => recordLoad(doc, { shown: [], coverage: [], load: { ranking: 'fallback' } }, { now: LATER }))).toBe('sealed');
    expect(codeOf(() => sealReview(doc, { now: LATER }))).toBe('sealed');
  });
});

describe('completeFollowUp', () => {
  const answers = { saw: 'The club, not the crop.', affectedDay: 'I went on a Saturday.', worthIt: 'yes', worthItNote: 'Barely an hour.' };

  it('is refused on a draft', () => {
    expect(codeOf(() => completeFollowUp(withMemory(), answers, { now: LATER }))).toBe('not_sealed');
  });

  it('saves the three answers together once, and refuses a second save', () => {
    const doc = completeFollowUp(sealReview(withMemory(), { now: NOW }), answers, { now: DUE });
    expect(doc.followUp).toEqual({ dueOn: '2026-07-01', ...answers, completedAt: '2026-07-01T18:00:00.000Z' });
    expect(codeOf(() => completeFollowUp(doc, answers, { now: DUE }))).toBe('followup_done');
    expect(codeOf(() => applySave(doc, { cursor: 1 }, { now: DUE }))).toBe('sealed');
  });

  it('accepts empty text answers and needs a worth-it choice', () => {
    const doc = completeFollowUp(sealReview(withMemory(), { now: NOW }), { saw: '', affectedDay: '', worthIt: 'unsure' }, { now: DUE });
    expect(doc.followUp).toEqual({ dueOn: '2026-07-01', saw: '', affectedDay: '', worthIt: 'unsure', completedAt: '2026-07-01T18:00:00.000Z' });
    expect(codeOf(() => completeFollowUp(sealReview(withMemory(), { now: NOW }), { saw: '', affectedDay: '', worthIt: 'perhaps' }, { now: DUE })))
      .toBe('invalid');
  });

  it('is refused before its due date and stays unanswered, so it can be answered later', () => {
    const doc = sealReview(withMemory(), { now: NOW });
    expect(codeOf(() => completeFollowUp(doc, answers, { now: NOW }))).toBe('not_due');
    expect(codeOf(() => completeFollowUp(doc, answers, { now: LATER }))).toBe('not_due');
    expect(doc.followUp).toEqual({ dueOn: '2026-07-01' });
    expect(completeFollowUp(doc, answers, { now: DUE }).followUp.completedAt).toBe('2026-07-01T18:00:00.000Z');
  });

  it('opens on the due date in the declared zone', () => {
    // 05:59 UTC on 1 July is still 30 June in Denver. One minute later it is 1 July there.
    const early = sealReview(withMemory(), { now: NOW });
    expect(codeOf(() => completeFollowUp(early, answers, { now: new Date('2026-07-01T05:59:00Z') }))).toBe('not_due');
    expect(completeFollowUp(early, answers, { now: new Date('2026-07-01T06:00:00Z') }).followUp.saw).toBe(answers.saw);
  });

  it('is still accepted more than 30 days past its due date', () => {
    const doc = completeFollowUp(sealReview(withMemory(), { now: NOW }), answers, { now: new Date('2026-09-15T18:00:00Z') });
    expect(doc.followUp.completedAt).toBe('2026-09-15T18:00:00.000Z');
    expect(followUpStatus(doc, '2026-09-15')).toEqual({ state: 'complete', noReturn: true });
  });
});

describe('followUpStatus', () => {
  const sealed = () => sealReview(withMemory(), { now: NOW }); // due 2026-07-01
  it('is none for a draft', () => {
    expect(followUpStatus(withMemory(), '2026-06-01')).toEqual({ state: 'none', noReturn: false });
  });
  it('waits, then falls due on the due date', () => {
    expect(followUpStatus(sealed(), '2026-06-30')).toEqual({ state: 'waiting', noReturn: false });
    expect(followUpStatus(sealed(), '2026-07-01')).toEqual({ state: 'due', noReturn: false });
    expect(followUpStatus(sealed(), '2026-07-31')).toEqual({ state: 'due', noReturn: false });
  });
  it('is a no return when unanswered more than 30 days past due, and stays answerable', () => {
    expect(followUpStatus(sealed(), '2026-08-01')).toEqual({ state: 'due', noReturn: true });
  });
  it('is complete once answered, and stays a no return when answered late', () => {
    const answers = { saw: 'x', affectedDay: 'y', worthIt: 'yes' };
    const onTime = completeFollowUp(sealed(), answers, { now: new Date('2026-07-05T18:00:00Z') });
    expect(followUpStatus(onTime, '2026-09-01')).toEqual({ state: 'complete', noReturn: false });
    const late = completeFollowUp(sealed(), answers, { now: new Date('2026-08-10T18:00:00Z') });
    expect(followUpStatus(late, '2026-09-01')).toEqual({ state: 'complete', noReturn: true });
    expect(late.followUp.saw).toBe('x');
  });
});

describe('helpers', () => {
  it('counts kept moments by how they were picked', () => {
    const doc = shown();
    doc.materials.push({ ref: { ...REF, date: '2025-09-01' }, label: 'b', shownAt: 'x', pickedBy: 'spread', kept: 'yes' });
    doc.materials.push({ ref: { ...REF, date: '2025-10-01' }, label: 'c', shownAt: 'x', pickedBy: 'spread', kept: 'no' });
    doc.materials[0].kept = 'yes';
    expect(keptCounts(doc)).toEqual({ model: 1, spread: 1 });
  });

  it('gives each ref one key', () => {
    expect(refKey(REF)).toBe(refKey({ date: '2025-08-10', source: 'calendar', context: 'lifelog' }));
    expect(refKey(REF)).not.toBe(refKey({ ...REF, key: 'a' }));
  });

  it('validates refs', () => {
    expect(validRef(REF)).toBe(true);
    expect(validRef({ ...REF, key: 'm1' })).toBe(true);
    expect(validRef({ context: 'notes', date: '2025-08-10', key: 'abc' })).toBe(true);
    expect(validRef({ context: 'notes' })).toBe(false);
    expect(validRef({ context: 'lifelog', source: 'calendar', date: 'yesterday' })).toBe(false);
    expect(validRef({ context: 'work', source: 'x', date: '2025-08-10' })).toBe(false);
    expect(validRef(null)).toBe(false);
  });

  it.each(['member', 'first.last', 'a_b-c', '0123456789abcdef0123456789abcdef'])('accepts the path segment %s', (value) => {
    expect(isSafeSegment(value)).toBe(true);
  });
  it.each(['', '.', '..', '../other', 'a/b', 'a\\b', '.hidden', 'a..b', 'x'.repeat(65), 7, null, undefined])(
    'refuses the path segment %s', (value) => { expect(isSafeSegment(value)).toBe(false); },
  );

  it('does date arithmetic on local dates and reads an instant in a zone', () => {
    expect(addDays('2026-02-27', 3)).toBe('2026-03-02');
    expect(addDays('2026-06-01', -1)).toBe('2026-05-31');
    expect(daysBetween('2025-06-01', '2026-06-01')).toBe(365);
    // Denver moved its clocks on 8 March 2026. Both instants are 23:30 local.
    expect(localDateIn('America/Denver', new Date('2026-03-08T06:30:00Z'))).toBe('2026-03-07');
    expect(localDateIn('America/Denver', new Date('2026-03-09T05:30:00Z'))).toBe('2026-03-08');
  });
});

describe('isReviewId', () => {
  it('accepts 32 lowercase hex characters and nothing else', () => {
    expect(isReviewId('0123456789abcdef0123456789abcdef')).toBe(true);
    for (const value of ['', 'aaa111', 'A'.repeat(32), 'a'.repeat(31), 'a'.repeat(33), `${'a'.repeat(31)}g`, `${'a'.repeat(32)}\n`, `../${'a'.repeat(29)}`, null, undefined, 7]) {
      expect(isReviewId(value)).toBe(false);
    }
  });
});

describe('growth caps', () => {
  it('records 20 loads on one review and refuses the next', () => {
    expect(MAX_LOADS).toBe(20);
    expect(MAX_REVIEWS).toBe(200);
    const doc = withMemory();
    const load = () => recordLoad(doc, { shown: [], coverage: [], load: { ranking: 'fallback' } }, { now: NOW });
    for (let n = 0; n < MAX_LOADS; n += 1) load();
    expect(doc.loads).toHaveLength(20);
    expect(codeOf(load)).toBe('load_limit');
    expect(doc.loads).toHaveLength(20);
  });
});
