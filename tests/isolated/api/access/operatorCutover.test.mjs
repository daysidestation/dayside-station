import { createOperatorCutover } from '#composition/access/operatorCutover.mjs';

it('holds the installed Admin writer without live inventory, coverage and current owner rehearsal', async () => {
  const householdId = 'alpha';
  const sourceDigest = 'a'.repeat(64);
  const origin = 'https://a.example';
  const clock = () => 1800000000000;
  const owner = { active: true, roles: ['owner'], accountId: 'adult', ageClass: 'adult', personId: 'one' };
  const rehearsal = { sourceDigest, passed: true, at: clock(), personId: 'one', factorRevision: 2, origins: { [origin]: 'a.example' } };
  const evidence = { schema: 'household-access-acceptance/v1', householdId,
    decisions: { 'second-factor': { choice: 'required', revision: 1 } },
    rehearsals: { 'factor-admin': rehearsal } };
  const writeAtomic = vi.fn();
  let mappedHousehold = householdId;
  const writer = createOperatorCutover({
    clock,
    configService: { getAllHouseholdIds: () => ['alpha','beta'], householdExists: id => id === householdId },
    dataService: {
      household: { writeAtomic, readStrictEntry: path => path === 'auth/access-acceptance' ? { found: true, value: evidence } : { found: false } },
      system: { readStrictEntry: () => ({ value: { domain_mapping: { 'a.example': mappedHousehold } } }) },
    },
    build: { diagnosticIdentity: () => ({ source: 'baked-build-metadata', commit: 'b'.repeat(40), metadataSha256: sourceDigest }) },
    scopedAuth: {
      accounts: { credentialFor: () => ({ passwordDigest: 'private' }) },
      directory: { member: () => owner }, memberships: { read: () => ({ members: [owner] }) },
      eligibilityConflicts: () => false, routes: { enabledFor: () => true },
      accountFactors: { origins: new Map([[origin,'a.example']]), repository: { read: () => ({ factor: { method: 'totp' }, revision: 2 }) } },
    },
  });
  const selection = { householdId, surfaceId: 'admin' };
  const report = await writer.preview(selection);
  expect(report.blockers).toEqual(expect.arrayContaining([
    { code: 'observation_incomplete' }, { code: 'runtime_unavailable' }, { code: 'surface_coverage_incomplete' },
  ]));
  const hold = { code: 'rehearsal_required', id: 'factor-admin' };
  expect(report.blockers).not.toContainEqual(hold);
  expect(JSON.stringify(report)).not.toContain('private');
  mappedHousehold = 'beta';
  expect((await writer.preview(selection)).blockers).toContainEqual(hold);
  mappedHousehold = householdId;
  rehearsal.factorRevision = 1;
  expect((await writer.preview(selection)).blockers).toContainEqual(hold);
  rehearsal.factorRevision = 2;
  rehearsal.at -= 8 * 86400000;
  expect((await writer.preview(selection)).blockers).toContainEqual(hold);
  await expect(writer.activate({ ...selection, expectedRevision: 0, sourceDigest })).rejects.toMatchObject({ code: 'cutover_not_ready' });
  await expect(writer.preview({ ...selection, householdId: 'unknown' })).rejects.toMatchObject({ code: 'foreign_resource' });
  expect(writeAtomic).not.toHaveBeenCalled();
});
