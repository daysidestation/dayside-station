import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlAccessCutoverStore } from '#adapters/auth/YamlAccessCutoverStore.mjs';
import { AccessCutover } from '#apps/auth/AccessCutover.mjs';
import { LocalOperatorAuthority } from '#apps/auth/LocalOperatorAuthority.mjs';
import { createOperatorRouter } from '#api/v1/routers/operator.mjs';
import { createInventoryCutoverReadiness } from '#composition/access/cutoverReadiness.mjs';

it('holds only the affected cutovers for missing evidence, preserves decisions after restart and rolls back to an unavailable operation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'iam-cutover-'));
  try {
    const days = 86_400_000;
    const now = Date.parse('2026-12-04T10:00:00Z');
    const configService = { getDataDir: () => root, getHouseholdPath: (relative, id) => join(root, id, relative) };
    const dataService = new DataService({ configService });
    const digest = 'a'.repeat(64);
    const evidence = {
      sourceDigest: digest, ownerReady: true, runtimeReady: true, surfaceCoverage: { ok: true }, activeSessions: 0,
      compatibility: { effects: ['scoped-session'], refused: ['lan-admin'], secret: 'never-project' },
      observation: { since: now - 7 * days, until: now, complete: true }, unmappedHosts: [], unprovisioned: [], conflicts: [],
      decisions: { 'lan-authority': { choice: 'scoped', revision: 1 }, 'second-factor': { choice: 'required', revision: 2 } },
      rehearsals: { 'browser-owner': { sourceDigest: digest, passed: true }, 'station-ready': { sourceDigest: digest, passed: true } },
    };
    const surfaces = {
      admin: { decisions: ['lan-authority', 'second-factor'], rehearsals: ['browser-owner'], factorRehearsal: 'factor-admin', affected: ['admin', 'admin-api'] },
      finance: { decisions: ['lan-authority', 'second-factor'], rehearsals: ['browser-owner'], factorRehearsal: 'factor-finance', affected: ['finance'] },
      station: { decisions: ['lan-authority'], rehearsals: ['station-ready'], affected: ['station'], requiresDrain: true },
    };
    const start = () => {
      const cutover = new AccessCutover({ store: new YamlAccessCutoverStore({ dataService }), clock: () => now,
        householdExists: id => ['a', 'b'].includes(id), surfaces, readinessFor: () => structuredClone(evidence) });
      const authority = new LocalOperatorAuthority({ verifyOperator: proof => proof === 'fixture-local-proof', cutover });
      const privateApp = express().use(createOperatorRouter({ authority, extractProof: req => req.get('X-Test-Proof') }));
      return { cutover, api: request(privateApp) };
    };
    const first = start();
    const op = (api, operation, body) => api.post('/' + operation).set('X-Test-Proof', 'fixture-local-proof').send(body);
    const select = { householdId: 'a', surfaceId: 'admin' };
    const activation = (surfaceId, householdId = 'a', expectedRevision = 0) => ({ householdId, surfaceId, expectedRevision, sourceDigest: digest });
    await first.api.post('/preview').send(select).expect(401);
    const preview = await op(first.api, 'preview', select).expect(200);
    expect(preview.body).toMatchObject({ householdId: 'a', surfaceId: 'admin', ready: false, revision: 0, productionWrites: 0,
      sourceDigest: digest, blockers: [expect.objectContaining({ code: 'rehearsal_required', id: 'factor-admin' })] });
    expect(JSON.stringify(preview.body)).not.toContain('never-project');
    expect(dataService.household.readStrict('auth/access-cutover', 'a')).toBeNull();
    await op(first.api, 'activate', activation('admin')).expect(409);
    await op(first.api, 'activate', activation('finance')).expect(409);

    delete evidence.decisions['second-factor'];
    await op(first.api, 'activate', activation('station')).expect(200);
    await op(first.api, 'activate', activation('admin', 'a', 1)).expect(409);
    evidence.observation.complete = false;
    await op(first.api, 'activate', activation('station', 'b')).expect(409);
    evidence.observation.complete = true;
    evidence.observation = { since: now - 8 * days, until: now - days, complete: true };
    await op(first.api, 'activate', activation('station', 'b')).expect(409);
    evidence.observation = { since: now - 7 * days, until: now, complete: true };
    evidence.unmappedHosts = ['unmapped.house.test'];
    await op(first.api, 'activate', activation('station', 'b')).expect(409);
    evidence.unmappedHosts = [];
    evidence.unprovisioned = [{ kind: 'device', id: 'unpaired' }];
    await op(first.api, 'activate', activation('station', 'b')).expect(409);
    evidence.unprovisioned = [];
    evidence.conflicts = ['ambiguous-legacy-owner'];
    await op(first.api, 'activate', activation('station', 'b')).expect(409);
    evidence.conflicts = [];
    evidence.activeSessions = 1;
    await op(first.api, 'activate', activation('station', 'b')).expect(409);
    evidence.activeSessions = 0;
    evidence.surfaceCoverage.ok = false;
    await op(first.api, 'activate', activation('station', 'b')).expect(409);
    evidence.surfaceCoverage.ok = true;

    const restarted = start();
    expect(restarted.cutover.mode('a', 'station')).toBe('enforce');
    expect(restarted.cutover.mode('b', 'station')).toBeNull();
    await op(restarted.api, 'rollback', { householdId: 'a', surfaceId: 'station', expectedRevision: 0 }).expect(409);
    await op(restarted.api, 'rollback', { householdId: 'a', surfaceId: 'station', expectedRevision: 1 }).expect(200);
    expect(start().cutover.mode('a', 'station')).toBe('closed');
    expect(start().cutover.mode('a', 'admin')).toBeNull();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('uses the latest complete inventory windows and filters missing credentials by household and surface', async () => {
  const now = Date.parse('2026-12-04T10:00:30Z');
  const report = vi.fn(async () => ({
    coverage: { complete: true }, hosts: [{ host: 'a.house.test', mapped: true }, { host: 'unmapped.house.test', mapped: false }],
    devices: [{ householdId: 'a', id: 'paired' }, { householdId: 'b', id: 'foreign' }],
    callers: [{ householdId: 'a', id: 'bot', kind: 'bot' }],
    unknown: [{ householdId: 'a', id: 'unsigned', kind: 'station' }],
  }));
  const readiness = createInventoryCutoverReadiness({ inventory: { report }, clock: () => now,
    scopedFacts: () => ({ ownerReady: true, sourceDigest: 'b'.repeat(64) }),
    requiresCredential: (_h, surface, row) => surface === 'screen' && row.kind === 'device',
    credentialReady: (_h, _s, row) => row.id === 'paired',
  });
  await expect(readiness('a', 'screen')).resolves.toMatchObject({ ownerReady: true, unmappedHosts: ['unmapped.house.test'],
    unprovisioned: [{ kind: 'device', id: 'unsigned' }] });
  expect(report).toHaveBeenCalledWith({ since: '2026-11-27T09:58:00.000Z', until: '2026-12-04T09:58:00.000Z' });
});
