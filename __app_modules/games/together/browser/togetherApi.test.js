import { describe, expect, it, vi } from 'vitest';
import { createTogetherApi, TOGETHER_BASE } from './togetherApi.js';

const reply = (status, body) => vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));

describe('createTogetherApi', () => {
  it('calls each route with its method and body', async () => {
    const fetchImpl = reply(200, { invitation: { id: 'i1' } });
    const api = createTogetherApi({ fetchImpl });
    await api.lobby({ title: 'chess', screenId: 'kiosk' });
    await api.invite({ title: 'chess', from: { screenId: 'kiosk', player: { id: 'a' } }, to: 'office' });
    await api.cancel('i 1', { by: 'kiosk' });
    await api.answer('i1', { by: 'office', play: true, invitee: { id: 'b' } });
    await api.report('i1', { by: 'office', blocked: { reason: 'Finish school first' } });
    await api.screen('office');
    const calls = fetchImpl.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url.replace(TOGETHER_BASE, ''), init?.body ? JSON.parse(init.body) : null]);
    expect(calls).toEqual([
      ['GET', '/lobby?title=chess&screenId=kiosk', null],
      ['POST', '/invitations', { title: 'chess', from: { screenId: 'kiosk', player: { id: 'a' } }, to: 'office' }],
      ['POST', '/invitations/i%201/cancel', { by: 'kiosk' }],
      ['POST', '/invitations/i1/answer', { by: 'office', play: true, invitee: { id: 'b' } }],
      ['POST', '/invitations/i1/report', { by: 'office', blocked: { reason: 'Finish school first' } }],
      ['GET', '/screens/office', null],
    ]);
  });

  it('returns a refusal with its invitation and reason instead of throwing, and a lost connection as network', async () => {
    const refused = createTogetherApi({ fetchImpl: reply(409, { error: 'earlier_invitation', message: 'Asked already', invitation: { id: 'e' }, why: 'off' }) });
    expect(await refused.invite({ title: 'chess', from: { screenId: 'a' }, to: 'b' })).toEqual({
      error: 'earlier_invitation', message: 'Asked already', status: 409, invitation: { id: 'e' }, why: 'off',
    });
    const lost = createTogetherApi({ fetchImpl: vi.fn(async () => { throw new Error('down'); }) });
    expect(await lost.screen('a')).toMatchObject({ error: 'network', status: 0 });
  });
});
