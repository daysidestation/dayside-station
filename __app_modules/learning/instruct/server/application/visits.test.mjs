import { expect, it } from 'vitest';
import { visitCallKind, visitPlaces } from './visits.mjs';

it('offers only the screens that declare how they take a visit', () => {
  expect(visitPlaces([
    { id: 'den-tv', name: 'Den TV', location: 'Den', capabilities: { visits: 'ask', contentControl: true } },
    { id: 'desk', name: null, location: null, capabilities: { visits: 'drop-in', contentControl: false } },
    { id: 'office', name: 'Office', capabilities: { visits: null } }, { id: 'lamp', capabilities: {} },
    { id: 'odd', name: 'Odd', capabilities: { visits: 'always' } },
  ])).toEqual([
    { id: 'den-tv', name: 'Den TV', location: 'Den', answer: 'ask', kind: 'screen' },
    { id: 'desk', name: 'desk', location: null, answer: 'drop-in', kind: 'page' },
  ]);
});
it('opens the visit page of that screen', () => expect(visitCallKind.view('den-tv')).toEqual({ open: 'visit/den-tv' }));

it('opens at the everyday volume and is not turned down, so the ring and the voice are heard', () => {
  expect(visitCallKind).toMatchObject({ holdsVolume: false, keepsVolume: false });
});
