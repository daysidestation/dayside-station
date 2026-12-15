import { describe, expect, it } from 'vitest';
import { Occurrence } from './Occurrence.mjs';
import { HeldRecord } from './HeldRecord.mjs';
import { OccurrenceId } from '../ids.mjs';
import { LocalDate, localDateOf } from '../value-objects/LocalDate.mjs';
import { heldValues, playedOf } from '../services/rotation.mjs';

const id = OccurrenceId.of('series-a', '2030-01-06');
const closedAt = new Date('2030-01-07T11:00:00Z');

function snapshot({ played = { 'item-a': { value: 'song:2', cursor: 'song:2' } }, heldOn = '2030-01-07' } = {}) {
  return HeldRecord.from({
    heldAt: closedAt.toISOString(),
    heldOn,
    heldLate: false,
    items: [{ itemId: 'item-a', title: 'Item A', image: '/media/img/item-a.jpg', value: 'song:2' }],
    participants: [{ ref: 'user:parent-1', display: { name: 'Parent 1', avatar: null } }],
    played,
  });
}

const closeInput = (record = snapshot()) => ({ at: closedAt, on: LocalDate.parse('2030-01-07'), snapshot: record });

describe('Occurrence', () => {
  it('a missing date is planned, version 0, recurring and default', () => {
    const occurrence = Occurrence.planned(id);
    expect(occurrence).toMatchObject({ status: 'planned', version: 0, origin: 'recurring', isClosed: false, launchedAt: null });
    expect(occurrence.isDefault()).toBe(true);
    expect(occurrence.effectiveDate.toString()).toBe('2030-01-06');
  });

  it('a date with no launch closes lapsed and moves no cursor', () => {
    const occurrence = Occurrence.planned(id);
    expect(occurrence.outcomeAtClose()).toBe('lapsed');
    occurrence.close('lapsed', { at: closedAt, on: LocalDate.parse('2030-01-07') });
    expect(occurrence).toMatchObject({ status: 'lapsed', isClosed: true, held: null });
    const earlier = Occurrence.planned(OccurrenceId.of('series-a', '2029-12-30'));
    earlier.markLaunched(new Date('2029-12-31T02:00:00Z'));
    earlier.close('held', closeInput(snapshot({ played: { 'item-a': { value: 'song:1', cursor: 'song:1' } } })));
    expect(heldValues([earlier, occurrence])).toEqual({ 'item-a': 'song:1' });
  });

  it('an opened-but-never-launched menu does not hold', () => {
    // Opening the menu touches nothing on the occurrence; only a launch does.
    const occurrence = Occurrence.planned(id);
    expect(occurrence.outcomeAtClose()).toBe('lapsed');
    occurrence.markLaunched(new Date('2030-01-07T02:00:00Z'));
    expect(occurrence.outcomeAtClose()).toBe('held');
  });

  it('a lapsed date corrected to held counts from then on', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.close('lapsed', { at: closedAt, on: LocalDate.parse('2030-01-07') });
    expect(heldValues([occurrence])).toEqual({});
    occurrence.close('held', closeInput());
    expect(occurrence.status).toBe('held');
    expect(heldValues([occurrence])).toEqual({ 'item-a': 'song:2' });
    // The correction is the one closed transition: held is terminal.
    expect(() => occurrence.close('lapsed', { at: closedAt, on: LocalDate.parse('2030-01-07') })).toThrow(expect.objectContaining({ code: 'occurrence_closed' }));
  });

  it('a reconciled correction is marked, and the mark survives a round trip', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.close('lapsed', { at: closedAt, on: LocalDate.parse('2030-01-07') });
    occurrence.close('held', { ...closeInput(), reconciled: true });
    expect(occurrence.toPlain().closed).toEqual({ at: closedAt.toISOString(), on: '2030-01-07', reconciled: true });
    expect(Occurrence.fromPlain(occurrence.toPlain()).toPlain().closed.reconciled).toBe(true);
  });

  it('close is idempotent', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.markLaunched(new Date('2030-01-07T02:00:00Z'));
    expect(occurrence.close('held', closeInput())).toBe(true);
    const plain = occurrence.toPlain();
    expect(occurrence.close('held', closeInput())).toBe(false);
    expect(occurrence.toPlain()).toEqual(plain);
  });

  it('a closed occurrence rejects every mutator', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.close('lapsed', { at: closedAt, on: LocalDate.parse('2030-01-07') });
    const closed = expect.objectContaining({ name: 'ValidationError', code: 'occurrence_closed' });
    expect(() => occurrence.markLaunched(new Date('2030-01-07T12:00:00Z'))).toThrow(closed);
    expect(() => occurrence.skip()).toThrow(closed);
    expect(() => occurrence.unskip()).toThrow(closed);
    expect(() => occurrence.move(LocalDate.parse('2030-01-08'))).toThrow(closed);
    expect(() => occurrence.close('skipped', { at: closedAt, on: LocalDate.parse('2030-01-07') })).toThrow(closed);
  });

  it('marks the first launch only', () => {
    const occurrence = Occurrence.planned(id);
    expect(occurrence.markLaunched(new Date('2030-01-07T02:00:00Z'))).toBe(true);
    expect(occurrence.markLaunched(new Date('2030-01-07T02:30:00Z'))).toBe(false);
    expect(occurrence.launchedAt.toISOString()).toBe('2030-01-07T02:00:00.000Z');
    expect(occurrence.isDefault()).toBe(false);
  });

  it('a skipped date closes skipped and keeps where it had moved to', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.move(LocalDate.parse('2030-01-08'));
    occurrence.skip();
    expect(occurrence.outcomeAtClose()).toBe('skipped');
    expect(() => occurrence.close('held', closeInput())).toThrow(expect.objectContaining({ code: 'invalid_close' }));
    occurrence.close('skipped', { at: closedAt, on: LocalDate.parse('2030-01-07') });
    expect(occurrence.movedTo.toString()).toBe('2030-01-08');
    expect(Occurrence.fromPlain(occurrence.toPlain()).movedTo.toString()).toBe('2030-01-08');
  });

  it('moving back to its own date is not moved', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.move(LocalDate.parse('2030-01-08'));
    occurrence.move(LocalDate.parse('2030-01-06'));
    expect(occurrence.movedTo).toBeNull();
    expect(occurrence.isDefault()).toBe(true);
  });

  it('held needs a snapshot; a closed record has no launch ids (H1)', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.markLaunched(new Date('2030-01-07T02:00:00Z'));
    expect(() => occurrence.close('held', { at: closedAt, on: LocalDate.parse('2030-01-07') })).toThrow(expect.objectContaining({ code: 'invalid_close' }));
    occurrence.close('held', closeInput());
    const plain = occurrence.toPlain();
    expect(JSON.stringify(plain)).not.toMatch(/launch_?id|al_/i);
    expect(plain).toMatchObject({ id: 'series-a/2030-01-06', status: 'held', launchedAt: '2030-01-07T02:00:00.000Z', closed: { at: closedAt.toISOString(), on: '2030-01-07' } });
  });

  it('round-trips through its plain form, version included', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.markLaunched(new Date('2030-01-07T02:00:00Z'));
    occurrence.close('held', closeInput());
    const again = Occurrence.fromPlain(occurrence.toPlain(), { version: 3 });
    expect(again.version).toBe(3);
    expect(again.toPlain()).toEqual(occurrence.toPlain());
    expect(again.held.played).toEqual({ 'item-a': { value: 'song:2', cursor: 'song:2' } });
  });

  it('heldOn survives a later timezone change', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.markLaunched(new Date('2030-01-07T02:00:00Z'));
    // Closed at 03:00 Pacific on Monday; the record keeps that local date.
    const on = localDateOf(closedAt, 'America/Los_Angeles');
    occurrence.close('held', { at: closedAt, on, snapshot: snapshot({ heldOn: on.toString() }) });
    const read = Occurrence.fromPlain(occurrence.toPlain());
    // Read again after the series moved to a zone where that instant is another date.
    expect(localDateOf(closedAt, 'Pacific/Kiritimati').toString()).toBe('2030-01-08');
    expect(read.held.heldOn.toString()).toBe('2030-01-07');
    expect(read.closed.on.toString()).toBe('2030-01-07');
  });

  it('refuses a malformed plain form', () => {
    expect(() => Occurrence.fromPlain({ id: 'series-a/2030-01-06', status: 'held' })).toThrow(expect.objectContaining({ name: 'ValidationError' }));
    expect(() => Occurrence.fromPlain({ id: 'series-a/2030-01-06', status: 'maybe' })).toThrow(expect.objectContaining({ code: 'invalid_occurrence', field: 'status' }));
  });
});

describe('rotation cursor', () => {
  it('a once value shows but leaves the cursor where it was', () => {
    const previous = { 'item-a': { value: 'song:1', cursor: 'song:1' } };
    const played = playedOf([
      { itemId: 'item-a', value: 'song:9', once: true },
      { itemId: 'item-b', value: 'video:1' },
      { itemId: 'item-c' },
    ], previous);
    expect(played).toEqual({
      'item-a': { value: 'song:9', cursor: 'song:1' },
      'item-b': { value: 'video:1', cursor: 'video:1' },
    });
  });
});
