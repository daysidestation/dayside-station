import express from 'express';
import request from 'supertest';
import { describe, it, expect, vi } from 'vitest';
import { createDeviceRouter } from './device.mjs';
function app() {
  const start = vi.fn().mockResolvedValue({status:'started'});
  const a = express(); a.use(express.json());
  a.use('/api/v1/device',createDeviceRouter({ambienceRuntime:{configured:async id=>id==='tv',service:{start},status:()=>({tier:'art',expiresAt:null})}}));
  return {a,start};
}
describe('ambience device endpoint', () => {
  it('defaults to art and api and returns remote status', async () => {
    const {a,start} = app();
    expect((await request(a).post('/api/v1/device/tv/ambience').send({})).status).toBe(200);
    expect(start).toHaveBeenCalledWith({deviceId:'tv',tier:'art',source:'api'});
    expect((await request(a).get('/api/v1/device/tv/ambience')).body).toEqual({tier:'art',expiresAt:null});
    expect((await request(a).get('/api/v1/device/other/ambience')).status).toBe(404);
  });
  it.each([{source:'step-back'},{ref:'art:x'},{at:'2026-12-25'},{tier:'bad'}])('rejects overrides %j', async body => {
    const {a,start}=app();
    expect((await request(a).post('/api/v1/device/tv/ambience').send(body)).status).toBe(400);
    expect(start).not.toHaveBeenCalled();
  });
  it('returns a delivery failure', async () => {
    const {a,start}=app(); start.mockResolvedValue({status:'failed'});
    expect((await request(a).post('/api/v1/device/tv/ambience').send({})).status).toBe(502);
  });
});
