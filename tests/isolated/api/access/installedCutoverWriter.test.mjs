import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createInstalledBrowserCutover } from '#composition/access/installedBrowserCutover.mjs';
import { createBrowserCutover } from '#composition/access/browserCutover.mjs';

it('uses the installed build and evidence, requires a live factor implementation, and persists closure for the selected surface', async () => {
  const root = mkdtempSync(join(tmpdir(), 'iam-installed-cutover-writer-'));
  try {
    const configService = { getDataDir: () => root, getAllHouseholdIds: () => ['family'], householdExists: id => id === 'family',
      getHouseholdPath: (relative, id) => join(root, id, relative) };
    const dataService = new DataService({ configService });
    const sourceDigest = 'a'.repeat(64);
    const personalSurfaces = ['feed-personal', 'triage-personal', 'journalist-personal'];
    const evidence = { schema: 'household-access-acceptance/v1', householdId: 'family', decisions: {
      'lan-authority': { choice: 'scoped', revision: 1 }, 'local-operator-proof': { choice: 'loopback-key', revision: 1 },
      'second-factor': { choice: 'required', revision: 1 },
    }, rehearsals: Object.fromEntries(['browser-owner', 'auto-household', 'admin', 'finance-household', 'factor-admin', 'factor-finance', 'media-playback']
      .map(name => [name, { sourceDigest, passed: true }])), credentials: [
        ...['admin', 'finance-household', 'media-playback', ...personalSurfaces].map(surfaceId => ({ surfaceId, kind: 'device', id: 'phone', use: 'other-surface' })),
        { surfaceId: 'auto-household', kind: 'device', id: 'phone', credential: { householdId: 'family', id: 'phone', version: 1 } },
      ] };
    const recordEvidence = () => dataService.household.writeAtomic('auth/access-acceptance', evidence, 'family');
    recordEvidence();
    let enrolled = true;
    let observed = true;
    let currentDevice = true;
    let runtimeOrigin = null;
    let mediaRuntime = false;
    const readyFactors = new Set();
    const owner = { householdId: 'family', personId: 'owner', accountId: 'account', active: true, ageClass: 'adult', roles: ['owner'] };
    const scopedAuth = { memberships: { read: () => ({ members: [owner] }) }, eligibilityConflicts: () => false,
      accounts: { credentialFor: () => enrolled ? { passwordDigest: 'synthetic' } : null }, routes: { enabledFor: () => true } };
    const clock = () => Date.parse('2026-12-04T12:30:00Z');
    const releaseBuild = 'd'.repeat(64);
    evidence.rehearsals['release-inventory'] = { sourceDigest, build: releaseBuild, passed: true, exitCode: 0, sourceCheckExitCode: 0 };
    recordEvidence();
    const setNetworkRevision = revision => dataService.system.writeAtomic('config/auth', { network_access: { family: { revision } } });
    setNetworkRevision(1);
    const receipt = surfaceId => ({ householdId: 'family', surfaceId, build: releaseBuild, sourceDigest,
      networkPolicyRevision: 1, decisions: structuredClone(evidence.decisions),
      kind: 'installed', previewWrites: 0, positive: { action: 'read own record', status: 200 },
      denied: { action: 'read foreign record', status: 403 }, foreignEffects: 0 });
    evidence.installedReceipts = Object.fromEntries(['admin', 'auto-household', 'finance-household', 'media-playback', ...personalSurfaces]
      .map(id => [id, receipt(id)]));
    recordEvidence();
    const writer = createInstalledBrowserCutover({ configService, dataService, scopedAuth, clock, releaseBuild,
      sourceIdentity: () => ({ source: 'baked-build-metadata', commit: 'b'.repeat(40), metadataSha256: sourceDigest }),
      checkCoverage: () => ({ ok: true }),
      factorReady: input => input.householdId === 'family' && input.sourceDigest === sourceDigest
        && input.rehearsal?.passed === true && readyFactors.has(input.surfaceId),
      credentialReady: () => currentDevice,
      surfaceReady: (_id, surfaceId) => surfaceId !== 'media-playback' || mediaRuntime,
      runtimeHostMapped: host => host === runtimeOrigin,
      inventory: { report: async () => ({ coverage: { complete: observed }, devices: [{ id: 'phone', householdId: 'family', lastSeen: clock() - 1000 }],
        callers: [], unknown: [], hosts: [{ host: 'family.test', mapped: true }] }) },
    });
    const select = surfaceId => ({ householdId: 'family', surfaceId });
    const auto = select('auto-household');
    expect((await writer.preview(auto)).unmappedHosts).toEqual(['family.test']);
    runtimeOrigin = 'family.test';
    const finance = await writer.preview(select('finance-household'));
    expect(finance.blockers).toEqual([{ code: 'rehearsal_required', id: 'factor-finance' }]);
    const admin = select('admin');
    expect((await writer.preview(admin)).blockers).toEqual([{ code: 'rehearsal_required', id: 'factor-admin' }]);
    const decision = evidence.decisions['second-factor'];
    delete evidence.decisions['second-factor'];
    recordEvidence();
    expect((await writer.preview(admin)).blockers).toContainEqual({ code: 'owner_decision_required', id: 'second-factor' });
    evidence.decisions['second-factor'] = decision;
    recordEvidence();
    readyFactors.add('admin');
    expect((await writer.preview(admin)).ready).toBe(true);
    await expect(writer.activate({ ...admin, sourceDigest, expectedRevision: 0 }, async () => readyFactors.delete('admin')))
      .rejects.toMatchObject({ code: 'stale_revision' });
    expect((await writer.preview(admin)).ready).toBe(false);
    const media = select('media-playback');
    expect((await writer.preview(media)).blockers).toContainEqual({ code: 'runtime_unavailable' });
    mediaRuntime = true;
    expect((await writer.preview(media)).ready).toBe(true);
    observed = false;
    expect((await writer.preview(auto)).blockers).toContainEqual({ code: 'observation_incomplete' });
    observed = true;
    expect((await writer.preview(auto)).ready).toBe(true);
    setNetworkRevision(2);
    await expect(writer.activate({ ...auto, sourceDigest, expectedRevision: 0 }))
      .rejects.toMatchObject({ code: 'cutover_not_ready', details: [{ code: 'rehearsal_required', id: 'installed-surface' }] });
    for (const installed of Object.values(evidence.installedReceipts)) installed.networkPolicyRevision = 2;
    recordEvidence();
    await expect(writer.activate({ ...auto, sourceDigest, expectedRevision: 0 }, async () => { evidence.installedReceipts['auto-household'].build = sourceDigest; recordEvidence(); }))
      .rejects.toMatchObject({ code: 'stale_revision' });
    expect((await writer.preview(auto)).blockers).toContainEqual({ code: 'rehearsal_required', id: 'installed-surface' });
    evidence.installedReceipts['auto-household'].build = releaseBuild;
    recordEvidence();
    await expect(writer.activate({ ...auto, sourceDigest, expectedRevision: 0 }, async () => { enrolled = false; }))
      .rejects.toMatchObject({ code: 'cutover_not_ready' });
    enrolled = true;
    await expect(writer.activate({ ...auto, sourceDigest, expectedRevision: 0 }, async () => { currentDevice = false; }))
      .rejects.toMatchObject({ code: 'cutover_not_ready', details: [{ code: 'credentials_unprovisioned' }] });
    currentDevice = true;
    await expect(writer.activate({ ...auto, sourceDigest, expectedRevision: 0 })).resolves.toMatchObject({ revision: 1, mode: 'enforce' });
    writer.rollback({ ...auto, expectedRevision: 1 });
    const restarted = createBrowserCutover({ dataService, householdExists: configService.householdExists, configuredMode: () => 'observe' });
    expect(() => restarted.surface('auto-household').captureAvailability('family')).toThrow(expect.objectContaining({ code: 'access_surface_unavailable' }));
    expect(restarted.surface('health-personal').enabledFor({ householdId: 'family' })).toBe(false);
    await expect(writer.activate({ ...media, sourceDigest, expectedRevision: 2 })).resolves.toMatchObject({ revision: 3, mode: 'enforce' });
    expect(restarted.surface('media-playback').enabledFor({ householdId: 'family' })).toBe(true);
    writer.rollback({ ...media, expectedRevision: 3 });
    expect(restarted.surface('media-playback').revisionFor('family')).toBeNull();
    let revision = 4;
    for (const id of personalSurfaces) {
      const surface = select(id);
      expect((await writer.preview(surface)).blockers).toEqual([{ code: 'rehearsal_required', id }]);
      evidence.rehearsals[id] = { sourceDigest, passed: true };
      recordEvidence();
      await expect(writer.activate({ ...surface, sourceDigest, expectedRevision: revision }))
        .resolves.toMatchObject({ revision: ++revision, mode: 'enforce' });
      expect(restarted.surface(id).enabledFor({ householdId: 'family' })).toBe(true);
      writer.rollback({ ...surface, expectedRevision: revision });
      revision += 1;
      expect(restarted.surface(id).revisionFor('family')).toBeNull();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
