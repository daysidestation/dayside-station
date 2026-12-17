import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createOperatorRouter } from '#api/v1/routers/operator.mjs';
import { LocalOperatorAuthority } from './LocalOperatorAuthority.mjs';

function provision() {
  const records = new Map();
  let now = 0;
  const store = {
    read: (householdId, personId) => records.get(JSON.stringify([householdId, personId])) ?? null,
    write: (householdId, personId, record) => records.set(JSON.stringify([householdId, personId]), record),
  };
  const verifyOperator = vi.fn(({ peer, key }) => peer === 'loopback' && key === 'current-key' ? { keyVersion: 7 } : null);
  const rotateOperator = vi.fn();
  const secrets = { issue: () => 'single-use-secret', digest: async value => 'hashed:' + value, verify: async (value, digest) => digest === 'hashed:' + value };
  const authority = new LocalOperatorAuthority({
    verifyRecovery: key => key === 'offline', consumeRecovery() {}, notifyRecovery() {}, revokeAccount() {},
    verifyOperator, rotateOperator, store, secrets, clock: () => now,
    findDesignatedOwner: (householdId, personId) => householdId === 'a' && personId === 'owner' ? { ageClass: 'adult' } : null,
    findRecoveryOwner: (householdId, personId) => householdId === 'a' && personId === 'owner'
      ? { ageClass: 'adult', accountId: 'owner-account', revision: 2, credentialRevision: 4 } : null,
    inspect: () => ({ householdId: 'a', ready: false }),
  });
  return { authority, rotateOperator, store, moveTime: value => { now = value; } };
}

describe('local operator provisioning', () => {
  it('denies proof from the wrong peer and returns only the preflight projection', async () => {
    const { authority } = provision();
    const privateApp = peer => express().use(createOperatorRouter({
      authority, extractProof: req => ({ peer, key: req.get('X-Operator-Key') }),
    }));
    const loopbackNoKey = await request(privateApp('loopback')).get('/preflight');
    const keyFromLan = await request(privateApp('lan')).get('/preflight').set('X-Operator-Key', 'current-key');
    const loopbackWithKey = await request(privateApp('loopback')).get('/preflight').set('X-Operator-Key', 'current-key');
    expect([loopbackNoKey.status, keyFromLan.status, loopbackWithKey.status]).toEqual([401, 401, 200]);
    expect(loopbackWithKey.body).toEqual({ householdId: 'a', ready: false });
    expect(loopbackWithKey.headers['cache-control']).toBe('no-store');
  });

  it('asks the trusted transport to verify each provisioning operation', async () => {
    const { authority, rotateOperator, store } = provision();
    const target = { householdId: 'a', personId: 'owner' };
    await expect(authority.bootstrapOwner(target, { peer: 'loopback' })).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(authority.bootstrapOwner(target, { peer: 'lan', key: 'current-key' })).rejects.toMatchObject({ code: 'unauthenticated' });
    const issued = await authority.bootstrapOwner(target, { peer: 'loopback', key: 'current-key' });
    expect(issued.secret).toBe('single-use-secret');
    expect(rotateOperator).toHaveBeenCalledWith({ keyVersion: 7 });
    expect(store.read('a', 'owner')).toMatchObject({ secretDigest: 'hashed:single-use-secret', keyVersion: 7 });
    expect(store.read('a', 'owner')).not.toHaveProperty('secret');
    await expect(authority.consumeBootstrap({ ...target, householdId: 'b', secret: issued.secret })).rejects.toMatchObject({ code: 'invalid_bootstrap' });
    expect(await authority.consumeBootstrap({ ...target, secret: issued.secret })).toMatchObject(target);
    await expect(authority.consumeBootstrap({ ...target, secret: issued.secret })).rejects.toMatchObject({ code: 'bootstrap_consumed' });
  });

  it('rejects a correct secret after its deadline', async () => {
    const { authority, moveTime } = provision();
    const target = { householdId: 'a', personId: 'owner' };
    const issued = await authority.bootstrapOwner(target, { peer: 'loopback', key: 'current-key' });
    moveTime(issued.expiresAt);
    await expect(authority.consumeBootstrap({ ...target, secret: issued.secret })).rejects.toMatchObject({ code: 'invalid_bootstrap' });
  });

  it('issues a one-use recovery proof through the operator router for the named adult and current credential revision', async () => {
    const { authority, rotateOperator, store } = provision();
    const app = express().use(createOperatorRouter({ authority,
      extractProof: req => ({ peer: 'loopback', key: req.get('X-Operator-Key') }),
    }));
    const target = { householdId: 'a', personId: 'owner' };
    await request(app).post('/recover-owner').send(target).expect(401);
    await request(app).post('/recover-owner').set('X-Operator-Key', 'current-key').send({ ...target, householdId: 'b' }).expect(404);
    await request(app).post('/recover-owner').set('X-Operator-Key', 'current-key').send(target).expect(401);
    const result = await request(app).post('/recover-owner').set('X-Operator-Key', 'current-key').set('X-Dayside-Recovery-Key', 'offline').send(target).expect(200);
    expect(result.body).toMatchObject({ ...target, secret: 'single-use-secret' });
    expect(rotateOperator).toHaveBeenCalledOnce();
    expect(store.read('a', 'owner')).toMatchObject({ kind: 'recovery', credentialRevision: 4, accountId: 'owner-account' });
    const establish = vi.fn(async () => ({ claimed: true }));
    await expect(authority.consumeBootstrap({ ...target, secret: result.body.secret }, establish)).resolves.toEqual({ claimed: true });
    expect(establish).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: 'recovery', credentialRevision: 4 }));
    await expect(authority.consumeBootstrap({ ...target, secret: result.body.secret }, establish)).rejects.toMatchObject({ code: 'bootstrap_consumed' });
  });
});
