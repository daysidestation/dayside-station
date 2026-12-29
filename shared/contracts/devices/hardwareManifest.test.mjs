import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hardwareKey, interfaceOf, keyFits } from './hardwareKey.mjs';
import { parseManifest } from './hardwareManifest.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/hardware-manifest.v1.json', import.meta.url), 'utf8'));
const usb = items => ({ ...fixture, interfaces: { ...fixture.interfaces, usb: { state: 'read', items } } });
const usbItems = items => parseManifest(usb(items)).interfaces.usb.items;
const stick = { key: 'usb:1a2b:3c4d:0123456789ab', basis: 'id', type: 'device', connected: true };
const hash = serial => createHash('sha256').update(serial).digest('hex').slice(0, 12);

describe('hardware-manifest.v1', () => {
  it('reads the shared example unchanged', () => expect(parseManifest(fixture)).toEqual(fixture));

  it('makes the hashes in the shared example from the webcam serial SERIAL-1 and the monitor serial number 1234567', () => {
    expect(fixture.interfaces.usb.items[0].key).toBe(`usb:1a2b:0001:${hash('SERIAL-1')}`);
    expect(fixture.interfaces.display.items[0].key).toBe(`display:ABC-0001:${hash('1234567')}`);
  });

  it('says so when an interface was not reported', () => {
    const { bluetooth, ...rest } = fixture.interfaces;
    expect(parseManifest({ ...fixture, interfaces: rest }).interfaces.bluetooth)
      .toEqual({ state: 'not_readable', reason: 'not_reported' });
  });

  it('refuses a raw serial, an unknown schema and a missing time', () => {
    expect(hardwareKey('usb:1a2b:3c4d:SERIAL-1')).toBe(false);
    expect(hardwareKey('display:ABC-0001:SERIAL-1')).toBe(false);
    expect(parseManifest({ ...fixture, schema: 'v2' })).toBeNull();
    expect(parseManifest({ ...fixture, readAt: undefined })).toBeNull();
  });

  // Date.parse reads "soon 1" as a day in 2001, and a time without a zone in the zone of whoever reads it.
  it.each(['soon', 'soon 1', '2026', '2026-01-01T10:00:00', '2026-02-30T10:00:00Z',
    '2026-02-29T23:00:00-07:00'])('refuses %s as a time', readAt =>
    expect(parseManifest({ ...fixture, readAt })).toBeNull());

  it('takes a leap day', () =>
    expect(parseManifest({ ...fixture, readAt: '2028-02-29T10:00:00Z' }).readAt).toBe('2028-02-29T10:00:00.000Z'));

  it('writes a time from any zone in UTC', () =>
    expect(parseManifest({ ...fixture, readAt: '2026-01-01T03:00:00.000000-07:00' }).readAt).toBe('2026-01-01T10:00:00.000Z'));

  it.each([
    ['usb:1a2b:3c4d:0123456789ab', 'id'], ['usb:1a2b:3c4d', 'model'], ['usb:1a2b:3c4d@1-4.2', 'place'],
    ['usb:1a2b:3c4d:0123456789ab@1-4.2', 'place'], ['display:ABC-0001:0123456789ab', 'id'], ['display:ABC-0001', 'model'],
    ['display:HDMI-A-1', 'place'], ['bluetooth:02:00:00:00:00:01', 'id'],
  ])('takes %s as %s and nothing else', (key, basis) =>
    expect(['id', 'model', 'place', undefined].filter(other => keyFits(key, other))).toEqual([basis]));

  it.each(['bluetooth:00:00:00:00:00:00', 'ethernet:ff:ff:ff:ff:ff:ff', 'wifi:02:00:00:00:00:00'])(
    'refuses %s: a stand-in address is shared by many devices', key => expect(hardwareKey(key)).toBe(false));

  it('reads an interface whose only item has a stand-in address as empty: the reader has to say not_readable', () => {
    const items = [{ ...stick, key: 'bluetooth:02:00:00:00:00:00' }];
    expect(parseManifest({ ...fixture, interfaces: { bluetooth: { state: 'read', items } } }).interfaces.bluetooth)
      .toEqual({ state: 'read', items: [] });
  });

  it.each([undefined, null, 7, {}, '', 'usb', 'constructor:x', '__proto__:x', 'usb:1a2b:3c4d@', 'usb:1a2b:3c4d@1@2',
    'bluetooth:02:00:00:00:00:0A'])('refuses %j as a key', key => {
    expect(hardwareKey(key)).toBe(false);
    expect(interfaceOf(key)).toBeNull();
    expect(keyFits(key, undefined)).toBe(false);
  });

  it('drops a bad item, a key of another interface and a repeated key, and keeps the rest', () => {
    const items = [null, 'x', [], stick, stick, { ...stick, key: 'bluetooth:02:00:00:00:00:01' },
      { ...stick, key: 'usb:1a2b:3c4d', connected: 'yes' }, { ...stick, key: 'usb:1a2b:3c4d' }];
    expect(usbItems(items)).toEqual([stick]);
  });

  it('drops functions and fields it does not know', () => {
    expect(usbItems([{ ...stick, serial: 'SERIAL-1', functions: ['serial', 'teleport'] }]))
      .toEqual([{ ...stick, functions: ['serial'] }]);
    expect(usbItems([{ ...stick, functions: ['constructor'], name: 7, place: 'a\nb', lastSeenAt: 'soon' }])).toEqual([stick]);
  });

  it.each([null, 7, 'x', []])('does not throw on %j where a manifest, its interfaces or one of them should be', odd => {
    const missing = { state: 'not_readable', reason: 'not_reported' };
    expect(parseManifest(odd)).toBeNull();
    expect(parseManifest({ ...fixture, interfaces: odd }).interfaces.usb).toEqual(missing);
    expect(parseManifest({ ...fixture, interfaces: { usb: odd } }).interfaces.usb).toEqual(missing);
  });
});
