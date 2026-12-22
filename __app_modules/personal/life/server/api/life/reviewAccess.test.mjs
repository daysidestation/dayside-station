import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createReviewAccess } from './reviewAccess.mjs';

function setup({ user, personal, authIdentity, isReviewOwner = () => true } = {}) {
  const seen = vi.fn();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (user) req.user = user;
    if (personal) req.personal = personal;
    if (authIdentity) req.authIdentity = authIdentity;
    req.lifeUsername = 'other';
    next();
  });
  app.use(createReviewAccess({ isReviewOwner }));
  // A terminal handler for every method and path.
  app.use((req, res) => { seen(req.reviewOwner); res.json({ owner: req.reviewOwner }); });
  return { http: request(app), seen };
}
const SIGNED_IN = { sub: 'member', sid: 'session-1' };

describe('review access rule', () => {
  it('answers 401 with no signed-in account', async () => {
    const { http, seen } = setup();
    await http.get('/').expect(401, { error: 'login_required' });
    expect(seen).not.toHaveBeenCalled();
  });

  it('answers 401 for a token without a session id', async () => {
    const { http, seen } = setup({ user: { sub: 'member', sid: null } });
    await http.get('/').expect(401, { error: 'login_required' });
    expect(seen).not.toHaveBeenCalled();
  });

  it('takes the owner from the session and from nothing the client sent', async () => {
    const { http } = setup({ user: SIGNED_IN });
    await http.post('/?username=other&personId=other&ownerId=other')
      .send({ username: 'other', personId: 'other', userId: 'other', ownerKey: 'other' })
      .expect(200, { owner: { ownerKey: 'member', sub: 'member' } });
  });

  it('answers 404 when the account has no profile or its name is not a safe path segment', async () => {
    const isReviewOwner = vi.fn(() => false);
    const { http, seen } = setup({ user: SIGNED_IN, isReviewOwner });
    await http.get('/').expect(404, { error: 'not_found' });
    expect(isReviewOwner).toHaveBeenCalledWith('member');
    expect(seen).not.toHaveBeenCalled();
  });

  it('marks every answer private and not to be stored', async () => {
    const { http } = setup({ user: SIGNED_IN });
    await http.get('/').expect('Cache-Control', 'private, no-store');
    await setup().http.get('/').expect('Cache-Control', 'private, no-store');
  });

  describe('when scoped sessions are enabled', () => {
    const personal = { storageKey: 'child-store', personId: 'child' };
    it('answers 404 to a guardian acting for a child', async () => {
      const { http, seen } = setup({
        user: { sub: 'guardian', sid: 'session-1' }, personal,
        authIdentity: { membership: { personId: 'guardian' } },
      });
      await http.get('/').expect(404, { error: 'not_found' });
      expect(seen).not.toHaveBeenCalled();
    });

    it('uses the storage key of the person when the actor is that person', async () => {
      const { http } = setup({
        user: { sub: 'child', sid: 'session-1' }, personal,
        authIdentity: { membership: { personId: 'child' } },
      });
      await http.get('/').expect(200, { owner: { ownerKey: 'child-store', sub: 'child' } });
    });
  });
});
