import { expect, it } from 'vitest';
import { PianoConfigProjection } from './PianoConfigProjection.mjs';

it('limits the household display to shared and individual playback settings', () => {
  const projection = new PianoConfigProjection({ configService: {
    getHouseholdAppConfig(id, app) {
      expect([id, app]).toEqual(['home', 'piano']);
      return { bridge_supervisor: { token: 'hidden' }, games: { active: true },
        office: { timing: { clickLeadMs: 2 }, private: true },
        pianos: { first: { keyboard: { startNote: 21 }, link_recovery: { host: 'private' } } } };
    },
    getHouseholdTimezone: id => id === 'home' ? 'UTC' : null,
  } });
  expect(projection.display('home')).toEqual({ householdTimezone: 'UTC', parsed: {
    games: { active: true }, office: { timing: { clickLeadMs: 2 } }, pianos: { first: { keyboard: { startNote: 21 } } },
  } });
});
