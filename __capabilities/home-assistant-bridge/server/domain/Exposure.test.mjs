import { describe, it, expect } from 'vitest';
import { normalizeExposure } from './Exposure.mjs';

describe('normalizeExposure', () => {
  it('treats absent config as nothing exposed', () => {
    expect(normalizeExposure(null)).toEqual({ gates: [], triggers: [] });
  });
  it('derives stable unique ids that ignore the display name', () => {
    const a = normalizeExposure({ gates: [{ id: 'school.day-complete', subject: { kind: 'learner', id: 'user_4' }, name: 'A' }] });
    const b = normalizeExposure({ gates: [{ id: 'school.day-complete', subject: { kind: 'learner', id: 'user_4' }, name: 'B' }] });
    expect(a.gates[0].uniqueId).toBe(b.gates[0].uniqueId);
    expect(a.gates[0].uniqueId).toBe('gate__school.day-complete__learner__user_4');
  });
  it('requires a gate subject', () => {
    expect(() => normalizeExposure({ gates: [{ id: 'g.one', name: 'One' }] })).toThrow(/subject/);
  });
  it('lowercases trigger values and defaults directions to false', () => {
    const { triggers } = normalizeExposure({ triggers: [{ location: 'livingroom', type: 'nfc', value: '04A1', name: 'Tag' }] });
    expect(triggers[0]).toMatchObject({ value: '04a1', inbound: false, outbound: false, uniqueId: 'trigger__livingroom__nfc__04a1' });
  });
  it('drops duplicates by unique id, first wins', () => {
    const g = { id: 'g.one', subject: { kind: 'household', id: 'home' }, name: 'One' };
    expect(normalizeExposure({ gates: [g, { ...g, name: 'Two' }] }).gates).toHaveLength(1);
  });
  const rejection = fn => { try { fn(); } catch (error) { return error; } return null; };
  it.each([
    ['gates is not an array', { gates: {} }, 'gates'],
    ['a gate entry is null', { gates: [null] }, 'gates[0]'],
    ['triggers is a string', { triggers: 'x' }, 'triggers'],
    ['a trigger entry is a string', { triggers: ['x'] }, 'triggers[0]'],
  ])('rejects malformed config as a 400 validation error when %s', (_label, raw, field) => {
    expect(rejection(() => normalizeExposure(raw))).toMatchObject({ name: 'ValidationError', code: 'INVALID_EXPOSURE', status: 400, field });
  });
  it('canonicalizes an nfc uid, so one tag spelled two ways is one entity', () => {
    const { triggers } = normalizeExposure({ triggers: [
      { location: 'livingroom', type: 'nfc', value: '04:A1', name: 'Tag' },
      { location: 'livingroom', type: 'nfc', value: '04a1', name: 'Same tag' },
      { location: 'livingroom', type: 'barcode', value: 'AB-12', name: 'Code' },
    ] });
    expect(triggers.map(t => [t.value, t.uniqueId])).toEqual([
      ['04a1', 'trigger__livingroom__nfc__04a1'],
      ['ab-12', 'trigger__livingroom__barcode__ab-12'],
    ]);
  });
  it('refuses an nfc uid that is only separators', () => {
    expect(() => normalizeExposure({ triggers: [{ location: 'livingroom', type: 'nfc', value: ':-:', name: 'T' }] }))
      .toThrow(expect.objectContaining({ code: 'INVALID_EXPOSURE', field: 'triggers[0].value' }));
  });
  it('canonicalizes a voice keyword the way device-dispatch keys it, so "Play Jazz" and "play_jazz" are one entity', () => {
    const { triggers } = normalizeExposure({ triggers: [
      { location: 'livingroom', type: 'voice', value: 'Play Jazz', name: 'A' },
      { location: 'livingroom', type: 'voice', value: 'play_jazz', name: 'B' },
    ] });
    expect(triggers).toHaveLength(1);
    expect(triggers[0]).toMatchObject({ value: 'play_jazz', uniqueId: 'trigger__livingroom__voice__play_jazz', name: 'A' });
  });
  it('refuses a voice keyword with no letters or digits', () => {
    expect(() => normalizeExposure({ triggers: [{ location: 'livingroom', type: 'voice', value: '!!', name: 'A' }] }))
      .toThrow(expect.objectContaining({ code: 'INVALID_EXPOSURE', field: 'triggers[0].value' }));
  });
  it('names the field on a missing value', () => {
    expect(rejection(() => normalizeExposure({ gates: [{ id: 'g.one', name: 'One' }] }))).toMatchObject({ name: 'ValidationError', field: 'gates[0].subject.kind' });
  });
  it.each([
    ['gate id', { gates: [{ id: 'a__b', subject: { kind: 'learner', id: 'user_4' }, name: 'X' }] }, 'gates[0].id'],
    ['subject kind', { gates: [{ id: 'g.one', subject: { kind: 'learner__x', id: 'user_4' }, name: 'X' }] }, 'gates[0].subject.kind'],
    ['subject id', { gates: [{ id: 'g.one', subject: { kind: 'learner', id: 'user__4' }, name: 'X' }] }, 'gates[0].subject.id'],
    ['trigger location', { triggers: [{ location: 'living__room', type: 'nfc', value: '04a1', name: 'T' }] }, 'triggers[0].location'],
    ['trigger type', { triggers: [{ location: 'livingroom', type: 'n__fc', value: '04a1', name: 'T' }] }, 'triggers[0].type'],
    ['trigger value', { triggers: [{ location: 'livingroom', type: 'nfc', value: '04__a1', name: 'T' }] }, 'triggers[0].value'],
  ])('rejects the unique-id separator in a %s so ids cannot collide', (_label, raw, field) => {
    expect(rejection(() => normalizeExposure(raw))).toMatchObject({ code: 'INVALID_EXPOSURE', status: 400, field });
  });
  it('allows the separator in a display name', () => {
    expect(normalizeExposure({ gates: [{ id: 'g.one', subject: { kind: 'household', id: 'home' }, name: 'A__B' }] }).gates[0].name).toBe('A__B');
  });
  it('rejects a trigger type outside nfc, state, barcode and voice, naming the field', () => {
    expect(rejection(() => normalizeExposure({ triggers: [{ location: 'hall', type: 'NFC', value: '04a1', name: 'Tag' }] })))
      .toMatchObject({ code: 'INVALID_EXPOSURE', status: 400, field: 'triggers[0].type' });
    for (const type of ['nfc', 'state', 'barcode', 'voice']) {
      expect(normalizeExposure({ triggers: [{ location: 'hall', type, value: 'ab', name: 'T' }] }).triggers[0].type).toBe(type);
    }
  });
});
