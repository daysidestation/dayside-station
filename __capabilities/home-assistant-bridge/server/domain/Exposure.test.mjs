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
});
