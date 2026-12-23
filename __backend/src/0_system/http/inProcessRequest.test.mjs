import express from 'express';
import { expect, it } from 'vitest';
import { requestInProcess } from './inProcessRequest.mjs';

const app = express();
app.use(express.json());
app.post('/echo', (req, res) => res.status(201).json({ body: req.body, host: req.get('host'), mark: req.get('x-mark'), ip: req.ip }));
app.get('/text', (_req, res) => res.send('plain'));
app.post('/broken', () => { throw new Error('broken'); });
app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));

it('hands over the body and headers and brings back the answer', async () => {
  expect(await requestInProcess(app, { path: '/echo', headers: { Host: 'home.test', 'X-Mark': 1 }, body: { a: 1 } }))
    .toEqual({ status: 201, body: { body: { a: 1 }, host: 'home.test', mark: '1', ip: '127.0.0.1' } });
});

it('answers for text, unknown paths and handlers that fail', async () => {
  expect(await requestInProcess(app, { method: 'GET', path: '/text' })).toEqual({ status: 200, body: 'plain' });
  expect((await requestInProcess(app, { path: '/none' })).status).toBe(404);
  expect(await requestInProcess(app, { path: '/broken' })).toEqual({ status: 500, body: { error: 'broken' } });
});
