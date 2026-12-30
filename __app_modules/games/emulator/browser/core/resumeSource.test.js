// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { whatToContinue } from '../../server/domain/savedGame.mjs';
import { resumeChoices, resumeSource } from './resumeSource.js';

const bytes = label => new Uint8Array(Buffer.from(label));

describe('resumeSource', () => {
  it('boots fresh with no record or after a recorded reset', () => {
    expect(resumeSource('battery', null)).toEqual({ kind: 'fresh', artifact: null });
    expect(resumeSource('battery', { kind: 'reset', snapshot: null, battery: null })).toEqual({ kind: 'fresh', artifact: null });
  });
  it('resumes a battery game from its in-game save even when a snapshot exists', () => {
    expect(resumeSource('battery', { kind: 'save', snapshot: bytes('s'), battery: bytes('b') })).toEqual({ kind: 'battery', artifact: 'battery' });
  });
  it('falls back to the snapshot for a battery game that has no in-game save yet', () => {
    expect(resumeSource('battery', { kind: 'baseline', snapshot: bytes('s'), battery: null })).toEqual({ kind: 'state', artifact: 'snapshot' });
  });
  it('resumes a state game from its snapshot', () => {
    expect(resumeSource('state', { kind: 'save', snapshot: bytes('s'), battery: bytes('b') })).toEqual({ kind: 'state', artifact: 'snapshot' });
  });
  it('refuses a non-reset record with nothing usable', () => {
    expect(() => resumeSource('battery', { kind: 'save', snapshot: null, battery: null })).toThrow(expect.objectContaining({ code: 'ECHECKPOINTCORRUPT' }));
  });
});

describe('resumeChoices', () => {
  const at = '2026-10-31T21:17:52.000Z';
  it('offers where they stopped first, which is never older, and the in-game save second for a battery game saved by the console', () => {
    expect(resumeChoices('battery', { kind: 'save', createdAt: at, snapshot: bytes('s'), battery: bytes('b') })).toEqual([
      { id: 'where-stopped', kind: 'state', artifact: 'snapshot', at },
      { id: 'continue', kind: 'battery', artifact: 'battery', at: null, leavesPlay: true },
    ]);
  });
  it('says when the person saved inside the game, when that is known', () => {
    const batteryAt = '2026-10-31T20:02:00.000Z';
    expect(resumeChoices('battery', { kind: 'save', createdAt: at, batteryAt, snapshot: bytes('s'), battery: bytes('b') }).map(choice => choice.at)).toEqual([at, batteryAt]);
  });
  it('knows from the record that nothing was played after the save in the game', () => {
    const record = { kind: 'save', createdAt: at, batteryAt: at, snapshot: bytes('s'), battery: bytes('b') };
    expect(resumeChoices('battery', record)[1].leavesPlay).toBe(true);
    expect(resumeChoices('battery', { ...record, batteryIsNew: true })[1].leavesPlay).toBe(false);
  });
  it('offers one choice when both are the same bytes', () => {
    const artifacts = { snapshot: { hash: 'h' }, battery: { hash: 'h' } };
    expect(resumeChoices('battery', { kind: 'save', createdAt: at, artifacts, snapshot: bytes('s'), battery: bytes('s') }).map(choice => choice.id)).toEqual(['continue']);
  });
  it('never offers a snapshot that was not captured together with the in-game save', () => {
    for (const kind of ['baseline', 'import', 'recover']) {
      expect(resumeChoices('battery', { kind, createdAt: at, snapshot: bytes('s'), battery: bytes('b') }).map(choice => choice.id)).toEqual(['continue']);
    }
  });
  it('offers the moment of a capture that was put back as one, and says when it was made', () => {
    expect(resumeChoices('battery', { kind: 'recover', oneCapture: true, createdAt: '2026-11-01T00:00:00.000Z', capturedAt: at, snapshot: bytes('s'), battery: bytes('b') }))
      .toMatchObject([{ id: 'where-stopped', at }, { id: 'continue' }]);
  });
  it('gives no time to a moment nobody can date', () => {
    expect(resumeChoices('state', { kind: 'baseline', createdAt: at, snapshot: bytes('s'), battery: null })[0].at).toBeNull();
    expect(resumeChoices('state', { kind: 'save', createdAt: '2026-11-01T00:00:00.000Z', capturedAt: at, snapshot: bytes('s'), battery: null })[0].at).toBe(at);
  });
  it('has a single choice when only one kind of progress exists, and none after a reset', () => {
    expect(resumeChoices('battery', { kind: 'import', createdAt: at, snapshot: null, battery: bytes('b') }).map(choice => choice.id)).toEqual(['continue']);
    expect(resumeChoices('battery', { kind: 'baseline', createdAt: at, snapshot: bytes('s'), battery: null }).map(choice => choice.id)).toEqual(['where-stopped']);
    expect(resumeChoices('state', { kind: 'save', createdAt: at, snapshot: bytes('s'), battery: null }).map(choice => choice.id)).toEqual(['where-stopped']);
    expect(resumeChoices('battery', { kind: 'reset', snapshot: null, battery: null })).toEqual([]);
    expect(resumeChoices('battery', null)).toEqual([]);
  });
});

describe('the list of saved games and the launch card', () => {
  const records = ['save', 'baseline', 'import', 'recover', 'reset'].flatMap(kind => (kind === 'reset' ? [[null, null]]
    : [['s', 'b'], ['s', null], [null, 'b'], [null, null]]).map(([snapshot, battery]) => ({ kind, snapshot: snapshot && bytes(snapshot), battery: battery && bytes(battery) })))
    .flatMap(record => [record, { ...record, oneCapture: true }]);
  it.each(['battery', 'state'])('offer the same for every record of a %s game', (saveMode) => {
    for (const record of records) {
      const ids = resumeChoices(saveMode, record).map(choice => choice.id);
      expect(whatToContinue(saveMode, { kind: record.kind, oneCapture: record.oneCapture, artifacts: record }), JSON.stringify(record))
        .toEqual({ save: ids.includes('continue'), moment: ids.includes('where-stopped') });
    }
  });
});
