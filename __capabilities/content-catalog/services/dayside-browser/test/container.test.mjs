import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('compose renders a nonroot private bridge with outbound access and ephemeral storage only', () => {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const config = JSON.parse(execFileSync('docker', ['compose', '-f', 'docker-compose.yaml', 'config', '--format', 'json'], { cwd, encoding: 'utf8' }));
  const service = config.services['dayside-browser'];
  assert.equal(service.user, 'pwuser');
  assert.equal(service.read_only, true);
  assert.deepEqual(service.cap_drop, ['ALL']);
  assert.equal(service.init, true);
  assert.equal(service.ports, undefined);
  assert.equal(service.volumes, undefined);
  assert.equal(service.environment, undefined);
  assert.equal(service.network_mode, undefined);
  assert.equal(service.tmpfs.length, 2);
  for (const name of Object.keys(service.networks)) assert.notEqual(config.networks[name].internal, true);
});

test('production overlay durably joins the authoritative daysidestation service to the sidecar', () => {
  const root = fileURLToPath(new URL('../../../../../', import.meta.url));
  const outside = mkdtempSync(path.join(tmpdir(), 'dayside-production-base-'));
  const base = path.join(outside, 'compose.yaml');
  writeFileSync(base, `services:\n  daysidestation:\n    image: daysidestation:compose-contract-fixture\n    networks: [default]\nnetworks:\n  default: {}\n`);
  let config;
  try {
    config = JSON.parse(execFileSync('docker', ['compose',
      '-f', base, '-f', 'tools/docker/dayside-browser.compose.yaml',
      'config', '--format', 'json'], { cwd: root, encoding: 'utf8' }));
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
  const backend = config.services.daysidestation;
  const browser = config.services['dayside-browser'];
  assert.equal(backend.environment.DAYSIDE_BROWSER_URL, 'http://dayside-browser:3000');
  assert.equal(Object.hasOwn(backend.networks, 'default'), true);
  assert.equal(Object.hasOwn(backend.networks, 'dayside-private'), true);
  assert.equal(Object.hasOwn(browser.networks, 'dayside-private'), true);
  assert.equal(browser.ports, undefined);
  assert.equal(browser.volumes, undefined);
  assert.deepEqual(browser.cap_drop, ['ALL']);
  assert.equal(browser.read_only, true);
  assert.equal(config.networks['dayside-private'].name, 'dayside-private');
  assert.equal(browser.build, undefined);
  assert.equal(browser.image, 'dayside-browser:1.63.0');
});
