// @vitest-environment node
import { expect, it } from 'vitest';
import { authenticatedGamingViewer } from './gaming.mjs';

it.each(['admin', 'owner'])('requires a game host role even for a signed-in %s', role => {
  const user = { sub: 'player', roles: [role] };
  expect(authenticatedGamingViewer({ user })).toEqual({ role: 'participant', participant_id: 'player' });
  expect(authenticatedGamingViewer({ user, roles: ['gaming-host'] })).toEqual({ role: 'host', participant_id: 'player' });
});

it('takes a paired screen as the host, and no other caller without a role', () => {
  expect(authenticatedGamingViewer({ screen: { id: 'den', householdId: 'home', shared: true } })).toEqual({ role: 'host', participant_id: null });
  // A screen known only by the name it sends, and one that may only look.
  expect(authenticatedGamingViewer({ screen: { id: 'den' } })).toEqual({});
  expect(authenticatedGamingViewer({ screen: { id: 'den', appId: 'party-games' } })).toEqual({});
  // Someone signed in on that screen is themselves.
  expect(authenticatedGamingViewer({ user: { sub: 'pat' }, screen: { id: 'den', shared: true } })).toEqual({ role: 'participant', participant_id: 'pat' });
});
