import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { handler, screenOrUserViewerFor, viewerFor } from './participantHttp.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';
import { screenIdentityResolver } from '../middleware/screenIdentityResolver.mjs';
import { createParticipantLaunchesRouter } from '../../../../__capabilities/content-catalog/server/api/participantLaunches.mjs';

describe('screens never sign in; only declared screens and signed-in people are viewers', () => {
  it('names a declared screen as itself, with the authority the network grants', () => {
    expect(screenOrUserViewerFor({ screen: { id: 'livingroom-tv' }, roles: ['sysadmin'] }, 'default'))
      .toEqual({ role: 'host', participant_id: 'screen:livingroom-tv', householdId: 'default' });
  });
  it.each(['owner', 'admin'])('recognizes a scoped %s without changing legacy host authority', role => {
    const user = { sub: 'person', hid: 'home', roles: [role] };
    const authIdentity = { householdId: 'home', membership: { personId: 'person', roles: [role] } };
    expect(() => viewerFor({ user }, 'home', true)).toThrow('Host authority required');
    expect(viewerFor({ user, roles: ['parent'] }, 'home', true).role).toBe('host');
    expect(viewerFor({ user, authIdentity }, 'home', true).role).toBe('host');
    expect(() => viewerFor({ user, authIdentity }, 'other', true)).toThrow('Household scope mismatch');
    expect(screenOrUserViewerFor({ user, authIdentity, screen: { id: 'display' } }, 'home'))
      .toEqual({ role: 'host', participant_id: 'person', householdId: 'home' });
  });
  it.each(['owner', 'admin'])('does not give a screen host privileges from a network %s role', role => {
    expect(screenOrUserViewerFor({ screen: { id: 'display' }, roles: [role] }, 'home'))
      .toEqual({ role: 'participant', participant_id: 'screen:display', householdId: 'home' });
  });
  it.each(['parent', 'gaming-host'])('keeps a screen host with the %s role', role => {
    expect(screenOrUserViewerFor({ screen: { id: 'display' }, roles: [role] }, 'home').role).toBe('host');
  });
  it('keeps a signed-in person as themselves', () => {
    expect(screenOrUserViewerFor({ user: { sub: 'kckern' }, roles: ['sysadmin'] }, 'default').participant_id).toBe('kckern');
  });
  it('refuses a caller that is neither, even with host roles from the network', () => {
    expect(() => screenOrUserViewerFor({ roles: ['sysadmin'] }, 'default')).toThrow('Authentication required');
  });
  it('refuses another household', () => {
    expect(() => screenOrUserViewerFor({ screen: { id: 'tv' }, householdId: 'other', roles: ['sysadmin'] }, 'default')).toThrow('Household scope mismatch');
  });
  it('a screen is never a sign-in: editing viewers still refuse it', () => {
    expect(() => viewerFor({ screen: { id: 'livingroom-tv' }, roles: ['sysadmin'] }, 'default', true)).toThrow('Authentication required');
  });
});

describe('screenIdentityResolver', () => {
  const run = (req, declared = () => true) => { screenIdentityResolver({ isDeclaredScreen: declared })(req, {}, () => {}); return req.screen; };
  const base = { isLocal: true, deviceIdSource: 'header', deviceId: 'fleet:livingroom-tv' };
  it('identifies a declared screen on the house network', () => expect(run({ ...base })).toEqual({ id: 'livingroom-tv' }));
  it('ignores an undeclared device', () => expect(run({ ...base }, () => false)).toBeUndefined());
  it('ignores a browser id', () => expect(run({ ...base, deviceId: 'browser:abc' })).toBeUndefined());
  it('ignores a device id guessed from the user agent', () => expect(run({ ...base, deviceIdSource: 'user-agent' })).toBeUndefined());
  it('ignores callers off the house network', () => expect(run({ ...base, isLocal: false })).toBeUndefined());
  it('does nothing for a signed-in person', () => expect(run({ ...base, user: { sub: 'kckern' } })).toBeUndefined());
  it('fails closed when the registry cannot be read', () => expect(run({ ...base }, () => { throw new Error('unreadable'); })).toBeUndefined());
});

describe('participant-launch routes', () => {
  const service = { inspect: async ({ viewer }) => ({ viewer }) };
  const app = (setup) => {
    const a = express(); a.use(express.json());
    a.use((req, _res, next) => { Object.assign(req, setup); next(); });
    a.use(createParticipantLaunchesRouter({ householdId: 'default', service, logger: null }));
    return a;
  };
  const body = { ref: { schema: 'participant-launch-ref/v1', provider: 'agenda', ref: 'x' }, action: 'open' };
  it('refuses a signed-out caller that is not a declared screen, even from a private address', async () => {
    const res = await request(app({ roles: ['sysadmin'], isLocal: true })).post('/inspect').send(body);
    expect([401, 404]).toContain(res.status);
  });
  it('accepts a declared screen without sign-in', async () => {
    const res = await request(app({ roles: ['sysadmin'], isLocal: true, screen: { id: 'livingroom-tv' } })).post('/inspect').send(body);
    expect(res.status).toBe(200);
    expect(res.body.viewer.participant_id).toBe('screen:livingroom-tv');
  });
});

describe('participant.http.error names its cause', () => {
  const fakeRes = () => { const res = { statusCode: 0, body: null }; res.status = (s) => { res.statusCode = s; return res; }; res.json = (b) => { res.body = b; return res; }; return res; };
  const req = { baseUrl: '/api/v1/participant-launches', path: '/begin', originalUrl: '/api/v1/participant-launches/begin?x=1' };
  const logger = () => { const calls = { warn: [], error: [] }; return { calls, warn: (...a) => calls.warn.push(a), error: (...a) => calls.error.push(a) }; };

  it('logs the message, field and path of a 422', async () => {
    const log = logger();
    const res = fakeRes();
    await handler(log, () => { throw Object.assign(new Error('Invalid return target'), { code: 'invalid_document', field: 'return_to' }); })(req, res);
    expect(res.statusCode).toBe(422);
    expect(log.calls.warn).toEqual([['participant.http.error', { code: 'invalid_document', status: 422, message: 'Invalid return target', field: 'return_to', path: '/api/v1/participant-launches/begin' }]]);
  });

  it('carries the provider and scope a provider sets', async () => {
    const log = logger();
    await handler(log, () => { throw Object.assign(new Error('Invalid launch ledger'), { code: 'invalid_document', provider: 'agenda', scopeId: 'series-a.occ-2030-01-06' }); })(req, fakeRes());
    expect(log.calls.warn[0][1]).toMatchObject({ provider: 'agenda', scopeId: 'series-a.occ-2030-01-06' });
  });

  it('maps ValidationError to 422 and never logs its value', async () => {
    const log = logger();
    const res = fakeRes();
    await handler(log, () => { throw new ValidationError('Invalid occurrence id', { code: 'invalid_occurrence_id', field: 'occurrence', value: 'secret-value' }); })(req, res);
    expect(res.statusCode).toBe(422);
    expect(res.body).toEqual({ code: 'invalid_occurrence_id', message: 'Invalid occurrence id', errors: [{ field: 'occurrence', message: 'Invalid occurrence id' }] });
    expect(JSON.stringify(log.calls)).not.toContain('secret-value');
    expect(log.calls.warn[0][1]).toEqual({ code: 'invalid_occurrence_id', status: 422, message: 'Invalid occurrence id', field: 'occurrence', path: '/api/v1/participant-launches/begin' });
  });

  it('a ValidationError without a code is still a 422', async () => {
    const res = fakeRes();
    await handler(logger(), () => { throw new ValidationError('Too few people', { field: 'participants' }); })(req, res);
    expect(res.statusCode).toBe(422);
    expect(res.body.code).toBe('validation_error');
  });

  it('logs the cause of a 500 but never sends it', async () => {
    const log = logger();
    const res = fakeRes();
    await handler(log, () => { throw Object.assign(new Error('Unreadable document at agendas/x.yml'), { code: 'boom' }); })(req, res);
    expect(res.statusCode).toBe(500);
    expect(res.body.message).toBe('Service unavailable');
    expect(log.calls.error[0][1]).toMatchObject({ code: 'boom', status: 500, message: 'Unreadable document at agendas/x.yml' });
  });
});
