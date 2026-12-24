import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { openSecondDoor } from './secondDoor.mjs';

const logger = () => ({ info: vi.fn(), warn: vi.fn() });

it('serves the same requests and sockets over HTTPS, and believes no forwarded address', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'door-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=station.example',
    '-keyout', join(directory, 'privkey.pem'), '-out', join(directory, 'fullchain.pem')], { stdio: 'ignore' });
  const server = createServer((req, res) => res.end(JSON.stringify([req.socket.encrypted, req.headers['x-forwarded-for'] ?? null, req.headers.host])));
  server.on('upgrade', (_req, socket) => socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\n'));
  const door = openSecondDoor({ server, directory, port: 0, host: '127.0.0.1', logger: logger() });
  await new Promise(done => door.once('listening', done));
  const ask = headers => new Promise((done, fail) => request({ host: '127.0.0.1', port: door.address().port, rejectUnauthorized: false,
    headers: { Host: 'station.example', ...headers } }).on('response', res => res.on('data', data => done(String(data))))
    .on('upgrade', res => done(res.statusCode)).on('error', fail).end());
  expect(JSON.parse(await ask({ 'X-Forwarded-For': '203.0.113.7' }))).toEqual([true, null, 'station.example']);
  expect(await ask({ Connection: 'Upgrade', Upgrade: 'test' })).toBe(101);
  const closed = new Promise(done => door.once('close', done));
  door.closeAllConnections();
  server.emit('close');
  await closed;
});

it('stays shut without a certificate, and never stops the server', () => {
  const log = logger();
  expect(openSecondDoor({ server: createServer(), directory: undefined, logger: log })).toBeNull();
  expect(log.warn).not.toHaveBeenCalled();
  expect(openSecondDoor({ server: createServer(), directory: '/nowhere', logger: log })).toBeNull();
  expect(log.warn).toHaveBeenCalledWith('server.second_door.not_opened', { code: 'ENOENT' });
});
