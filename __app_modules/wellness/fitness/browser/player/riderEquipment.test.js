import { describe, expect, it } from 'vitest';
import { groupRiderEquipment } from './riderEquipment.js';

const bike = { equipmentId: 'b', kind: 'bike', name: 'Cycle', snapshot: { cadence: 82 } };
const mat = { equipmentId: 'm', kind: 'mat', name: 'Mat', snapshot: { spm: 112 } };
const ball = { equipmentId: 'a', kind: 'ball', name: 'Ball', snapshot: { punches: 373 } };
const riders = [{ deviceId: 'hr', ids: ['p'] }];
const group = id => groupRiderEquipment(riders, [bike], () => id);

describe('groupRiderEquipment', () => {
  it('attaches a claimed reading only to its visible rider', () => {
    expect(group('p').byDevice.get('hr')).toEqual([bike]);
    expect(group('p').standalone).toEqual([]);
  });

  it('leaves absent and unclaimed riders’ equipment standalone', () => {
    expect(group('missing').standalone).toEqual([bike]);
    expect(group(null).standalone).toEqual([bike]);
  });

  it('keeps the mat standalone once the session pick expires', () => {
    const readings = [mat];
    let pick = 'p';
    const resolve = () => groupRiderEquipment(riders, readings, () => pick);
    expect(resolve().byDevice.get('hr')).toEqual([mat]);
    pick = null;
    expect(resolve().standalone).toEqual([mat]);
  });

  it('moves all readings once in source order without a sensor update or input changes', () => {
    const visible = [
      { deviceId: 'hrA', ids: ['A'] },
      { deviceId: 'hrB', ids: ['participantB', 'B'] },
    ];
    const readings = [bike, mat, ball];
    const original = structuredClone({ visible, readings });
    let claim = 'A';
    const resolve = () => groupRiderEquipment(visible, readings, () => claim);
    const first = resolve();
    claim = 'B';
    const second = resolve();
    expect([...first.byDevice]).toEqual([['hrA', readings]]);
    expect([...second.byDevice]).toEqual([['hrB', readings]]);
    expect(first.standalone).toEqual([]);
    expect(second.standalone).toEqual([]);
    expect({ visible, readings }).toEqual(original);
  });

  it('matches exact IDs once and ignores display names and avatars', () => {
    const visible = [
      { deviceId: 'hrA', ids: ['p'], name: 'P', avatar: 'guest' },
      { deviceId: 'hrB', ids: ['p'] },
    ];
    const claims = { b: 'p', m: 'P', a: 'guest' };
    const result = groupRiderEquipment(visible, [bike, mat, ball], id => claims[id]);
    expect([...result.byDevice]).toEqual([['hrA', [bike]]]);
    expect(result.standalone).toEqual([mat, ball]);
  });
});
