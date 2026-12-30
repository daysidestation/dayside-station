import express from 'express';
import request from 'supertest';
import { it, expect, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDemoReset } from './demoReset.mjs';
import { createDemoResetRouter } from '#api/v1/routers/admin/director.mjs';
import { checkStorage, emptyStation } from '../../../tools/docker/demo-bin/reset.mjs';

const env = { DAYSIDE_DEMO_RESET: 'true', DAYSIDE_RESET_ARMED: 'true' };
it('requires both explicit opt-in and the supervisor', () => {
  for (const options of [{}, { DAYSIDE_DEMO_RESET: 'true' }, { ...env, DAYSIDE_DEMO_RESET: '1' }, { DAYSIDE_RESET_ARMED: 'true' }]) {
    expect(createDemoReset({ env: options })).toBeNull();
  }
});

it('rejects unauthorized, stale, unconfirmed and repeated commands', async () => {
  const stop = vi.fn();
  const demoReset = createDemoReset({
    env, stop, checkAuthority: req => ({ allowed: req.get('admin') === 'yes', status: req.user ? 403 : 401 }),
  });
  const app = express().use(express.json()).use((req, res, next) => {
    if (req.get('admin')) req.user = { sub: 'owner' };
    next();
  }).use(createDemoResetRouter({ demoReset }));
  const body = { confirmation: 'RESET DEMO', challenge: demoReset.challenge };
  const send = values => request(app).post('/reset').set('admin','yes').send(values);
  await request(app).post('/reset').send(body).expect(401);
  await request(app).post('/reset').set('admin','no').send(body).expect(403);
  await send({ ...body, confirmation: '' }).expect(409);
  await send({ ...body, challenge: createDemoReset({ env, stop }).challenge }).expect(409);
  expect(stop).not.toHaveBeenCalled();
  await send(body).expect(202);
  await send(body).expect(409);
  expect(stop).toHaveBeenCalledTimes(1);
});

it('rejects a missing lock, other storage and nested mounts', () => {
  const root = '/tmp/runs/oyl-20261230123456-100';
  const mounts = ['data','media'].map(name => '1 0 8:1 '+root+'/'+name+' /usr/src/app/'+name+' rw,relatime').join('\n');
  const info = mounts+'\n3 0 8:1 /lock /run/demo-writer.lock ro';
  checkStorage(info, root);
  expect(() => checkStorage(mounts, root)).toThrow();
  expect(() => checkStorage(info, root+'1')).toThrow();
  expect(() => checkStorage(info+'\n4 0 8:1 /other /usr/src/app/media/photos rw', root)).toThrow();
});

it('clears hidden state and media twice without following links', () => {
  const root = mkdtempSync(join(tmpdir(), 'reset-demo-'));
  try {
    const data = join(root, 'data'), media = join(root, 'media');
    mkdirSync(data);
    mkdirSync(media);
    const outside = join(root, 'other');
    writeFileSync(outside, 'keep');
    for (let i = 0; i < 2; i++) {
      mkdirSync(join(data, '.demo-retake'));
      writeFileSync(join(data, 'owner'), 'owner');
      symlinkSync(outside, join(media, 'link'));
      emptyStation(data, media);
      expect(readdirSync(data)).toEqual([]);
      expect(readdirSync(media)).toEqual([]);
      expect(existsSync(outside)).toBe(true);
    }
  } finally { rmSync(root, { recursive: true }); }
});
