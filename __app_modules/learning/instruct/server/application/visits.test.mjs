import { expect, it } from 'vitest';
import { visitCallKind, visitPlaces } from './visits.mjs';

it('offers only the screens that declare how they take a visit', () => {
  expect(visitPlaces([
    { id: 'den-tv', name: 'Den TV', location: 'Den', capabilities: { visits: 'ask' } },
    { id: 'desk', name: null, location: null, capabilities: { visits: 'drop-in' } },
    { id: 'office', name: 'Office', capabilities: { visits: null } }, { id: 'lamp', capabilities: {} },
    { id: 'odd', name: 'Odd', capabilities: { visits: 'always' } },
  ])).toEqual([
    { id: 'den-tv', name: 'Den TV', location: 'Den', answer: 'ask', kind: 'screen' },
    { id: 'desk', name: 'desk', location: null, answer: 'drop-in', kind: 'screen' },
  ]);
});
it('opens the visit page of that screen', () => expect(visitCallKind.view('den-tv')).toEqual({ open: 'visit/den-tv' }));
