import { CanvasRenderingContext2D } from 'canvas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocumentEscPosRenderer } from '../../../../../../__capabilities/printing/server/esc-pos.mjs';
import { RecordCardScanOutcome } from '../../application/documents/RecordCardScanOutcome.mjs';
import { resultDocument } from '../../domain/documents/receipts.mjs';
import { createEvent } from '../../domain/sessions/sessionEvents.mjs';
import { createDocumentReceiptRenderer } from './DocumentReceiptRenderer.mjs';
import { documentReceiptTheme as theme } from './documentReceiptTheme.mjs';
import { renderSessionResultPng } from './SessionResultRenderer.mjs';

// IF10.4: one graded result leaves in three formats that round differently on purpose: the retained PNG prints
// 33.33%, the receipt 33%, the text receipt "1 of 3 correct". All three must describe the same assessment.
let drawn;
const originalFillText = CanvasRenderingContext2D.prototype.fillText;
beforeEach(() => {
  drawn = [];
  CanvasRenderingContext2D.prototype.fillText = function fillText(text, ...rest) {
    drawn.push(String(text));
    return originalFillText.call(this, text, ...rest);
  };
});
afterEach(() => { CanvasRenderingContext2D.prototype.fillText = originalFillText; });

const noLog = { info() {}, warn() {}, error() {}, debug() {} };
const png = async (model) => { drawn = []; await renderSessionResultPng(model); return drawn; };
const receipt = async (document) => { drawn = []; await createDocumentReceiptRenderer({ theme }).createCanvas(document, { tokens: {} }); return drawn; };
const textReceipt = document => createDocumentEscPosRenderer().render(document).items
  .filter(({ type }) => type === 'text').map(({ content }) => content);

const result = extra => resultDocument({ sessionId: 'ses_1', unitTitle: 'Unit One', result: 'failed', ...extra });

async function gradeOneOfThree(statuses = ['incorrect', 'correct', 'incorrect']) {
  const events = [];
  for (const payload of [
    { type: 'created', at: '2026-08-05T00:00:00.000Z', sessionId: 'ses_1', unitId: 'unit-1', learnerId: 'learner4' },
    { type: 'issued', at: '2026-08-05T00:01:00.000Z', sessionId: 'ses_1', artifactId: 'art-1' },
  ]) events.push({ ...createEvent(payload).event, seq: events.length + 1 });
  const attempts = [];
  const renderMachineResult = vi.fn(async () => Buffer.from('png'));
  const outcome = await new RecordCardScanOutcome({
    datastore: { readAllAttempts: () => attempts, readAttemptsInRange: () => attempts, appendAttempt: (_id, attempt) => { attempts.push(attempt); return attempt; } },
    sessions: { readEvents: async () => structuredClone(events), appendEvent: async (_id, event) => { events.push({ ...event, seq: events.length + 1 }); } },
    resultArtifacts: { putMachineIfAbsent: async () => ({ created: true }) }, renderMachineResult, logger: noLog,
  }).execute({ testId: '1234567', card: {
    cardId: '1234567', recordId: 'arts/quiz-1@abcdef123:v0:1-3', documentId: 'arts/quiz-1', rev: 'abcdef123', variant: 0,
    learnerId: 'learner4', sessionId: 'ses_1', revisionSuperseded: false, renderedAt: '2026-08-04T00:00:00.000Z',
    totalPoints: 3, earnedPoints: 1, unscannedItems: [],
    results: statuses.map((status, index) => ({ row: index + 1, itemId: `q${index + 1}`, itemType: 'multiple_choice',
      status, given: status === 'blank' ? null : 'blue', points: 1, earned: status === 'correct' ? 1 : 0, concepts: [] })),
  } });
  return { outcome, model: renderMachineResult.mock.calls[0]?.[0] ?? null };
}

describe('IF10.4: one assessment in every result format', () => {
  it('shows one of three correct as the same result on the PNG, the receipt and the text receipt', async () => {
    const { outcome, model } = await gradeOneOfThree();
    const { percent, correctCount, totalCount } = outcome.session;
    expect([correctCount, totalCount]).toEqual([1, 3]);
    const document = result({ percent, correctCount, totalCount, marks: [false, true, false] });

    const image = await png(model);
    expect(image).toEqual(expect.arrayContaining(['33.33%', '1 of 3 correct']));
    expect(image.filter(text => text.startsWith('Mark:'))).toEqual([
      'Mark: blue  ·  incorrect', 'Mark: blue  ·  correct', 'Mark: blue  ·  incorrect',
    ]);
    expect(await receipt(document)).toContain('1/3 · 33%');
    const text = textReceipt(document);
    expect(text).toEqual(expect.arrayContaining(['1 of 3 correct', 'Check again: 1, 3']));
    expect(text.join('\n')).not.toContain('%');
  });

  it('derives the same receipt percent from the counts when no percent was supplied', async () => {
    expect(await receipt(result({ correctCount: 1, totalCount: 3 }))).toContain('1/3 · 33%');
  });

  it('a sheet with a blank row makes no result in any format', async () => {
    const { outcome, model } = await gradeOneOfThree(['incorrect', 'correct', 'blank']);
    expect(outcome.session).toMatchObject({ advancedTo: null, reason: 'partial-scan' });
    expect(model).toBeNull();
  });

  it('marks that do not cover every question name no missed question', async () => {
    const document = result({ correctCount: 1, totalCount: 3, marks: [false] });
    expect(textReceipt(document).join('\n')).not.toContain('Check again');
    expect(await receipt(document)).toContain('1/3 · 33%');
  });

  it('missing counts never become a zero score', async () => {
    expect(await png({ title: 'Unit One', subtitle: '', kind: 'omr', sessionId: 'ses_1', score: null })).toContain('No score');
    const zero = await png({ title: 'Unit One', subtitle: '', kind: 'omr', sessionId: 'ses_1', score: { percent: 0, correctCount: 0, totalCount: 3 } });
    expect(zero).toEqual(expect.arrayContaining(['0%', '0 of 3 correct']));

    const uncounted = result({});
    for (const texts of [await receipt(uncounted), textReceipt(uncounted)]) {
      expect(texts.join('\n')).not.toMatch(/\d%|\d ?\/ ?\d| of \d|null|undefined|NaN/);
    }
    expect((await receipt(result({ percent: 33.33 }))).join('\n')).toMatch(/· 33%/);
  });
});
