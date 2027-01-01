import { observeOutcome } from '../../../_lib/api-contract/observeOutcome.mjs';
import { expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guardLocalWorkload } from '../../../../tools/cli/_workloadGuard.mjs';
import { checkCliDispatch } from '#composition/access/workloadPolicies.mjs';
import { main } from '../../../../tools/cli/identity-access.cli.mjs';

it('checks operator proof before reading scoped logs and rejects unbound personal commands', async () => {
  const root = mkdtempSync(join(tmpdir(), 'scoped-cli-'));
  try {
    const data = join(root, 'data');
    mkdirSync(data);
    const env = { DAYSIDE_DATA_PATH: data, DAYSIDE_LOGSTORE: 'synthetic',
      DAYSIDE_OPERATOR_KEY_FILE: join(root, 'key'), DAYSIDE_OPERATOR_URL: 'http://127.0.0.1:1234' };
    await expect(guardLocalWorkload('dscli memory get', env)).rejects.toThrow('private operator key');
    mkdirSync(join(data, 'household'));
    await guardLocalWorkload('dscli memory get', env);
    mkdirSync(join(data, 'household-east'));
    writeFileSync(env.DAYSIDE_OPERATOR_KEY_FILE, 'synthetic-private-key', { mode: 0o600 });
    let live = true;
    const fetchImpl = vi.fn(async () => ({ ok: live, status: live ? 200 : 401, json: async () => ({ authorized: true }) }));
    const bootstrap = { resolveDataDir: () => data,
      getConfigService: async () => ({ getDataDir: () => data, getDefaultHouseholdId: () => 'primary' }) };
    const parsed = { subcommand: 'health', flags: { user: 'alice' } };
    expect(await guardLocalWorkload('dscli health aggregate', env, fetchImpl, parsed, bootstrap)).toBe('primary');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      operation: 'dscli health aggregate', personId: 'alice', dataRoot: data, householdId: 'primary',
    });
    await expect(guardLocalWorkload('dscli health aggregate', env, fetchImpl,
      { subcommand: 'health', flags: {} }, bootstrap)).rejects.toThrow('explicit user');
    const life = { subcommand: 'life', flags: {} };
    await expect(guardLocalWorkload('dscli life context', env, fetchImpl, life, bootstrap)).rejects.toThrow('explicit user');
    expect(await guardLocalWorkload('dscli life context', { ...env, DSCLI_USER_ID: 'alice' }, fetchImpl, life, bootstrap)).toBe('primary');
    expect(life.flags.user).toBe('alice');
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({
      operation: 'dscli life context', personId: 'alice', dataRoot: data, householdId: 'primary',
    });
    live = false;
    const createInventory = vi.fn();
    const code = await main(['inventory', '--since', 'start', '--until', 'end'],
      { env, createInventory, fetchImpl, errors: { write: vi.fn() } });
    expect(code).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(createInventory).not.toHaveBeenCalled();
  } finally { rmSync(root, { recursive: true }); }
});

it('binds delegation to the command, data root, household and active person', async () => {
  const receipt = { ownerId: 'home', operation: 'cli.health.aggregate', personId: 'alice' };
  const dispatch = vi.fn((_operation, effect) => effect(receipt));
  const runtime = { householdId: 'home', dataRoot: '/data', dispatch, ready: () => true };
  const valid = { operation: 'dscli health aggregate', householdId: 'home', personId: 'alice', dataRoot: '/data' };
  for (const change of [{ dataRoot: '/other' }, { householdId: 'east' }, { operation: 'ambient-tv' },
    { operation: 'identity-access inventory' }, { operation: 'dscli health new' }]) {
    expect(await checkCliDispatch(runtime, { ...valid, ...change })).toBe(false);
  }
  expect(dispatch).not.toHaveBeenCalled();
  expect(await checkCliDispatch(runtime, valid)).toBe(true);
  expect(await checkCliDispatch(runtime, { ...valid, personId: 'bob' })).toBe(false);
  expect(await checkCliDispatch(runtime, { ...valid, operation: 'dscli health compare' })).toBe(false);
  expect(await checkCliDispatch({ ...runtime, ready: () => false }, valid)).toBe(false);
});

it('requires operator authentication and a live exact grant for each installed dscli action', async () => {
  const { LocalOperatorAuthority } = await import('#apps/auth/LocalOperatorAuthority.mjs');
  const { inspectInstalledCli, createJobDispatch } = await import('#composition/access/workloadSurfaceInventory.mjs');
  const { mounted } = await inspectInstalledCli();
  const commands = mounted.filter(row => row.operation.startsWith('dscli '));
  expect(commands).toHaveLength(92);
  // Every command has four separate scenarios. The original commands also
  // retain their ordered operator-authorization observation.
  const individual = new Set(['page', 'touch', 'key', 'type', 'notes', 'open', 'hold', 'screen', 'reboot', 'test',
    'see', 'home', 'state', 'move', 'eval', 'measure', 'load', 'watch', 'checks', 'update']
    .map(verb => 'cli.device.' + verb));
  for (const { operation, workloadAction } of commands) {
    const [, owner, verb] = operation.split(' ');
    const id = 'cli.' + owner + '.' + verb;
    expect(workloadAction).toBe(id);
    const separate = individual.delete(id);
    const record = (scenario, outcome) => {
      if (!separate) observeOutcome(id, 'operator-authorization', outcome);
      observeOutcome(id, scenario, outcome);
    };
    let live = true;
    let cliGrant = true;
    const verifyWorkload = vi.fn(async request => live && request.operation === 'job.run' &&
      request.target.id === id && request.target.type === 'job.alice' && request.target.householdId === 'home'
      ? { kind: 'service', principalId: 'worker', householdId: 'home', version: 1 } : null);
    const dispatch = createJobDispatch({ registry: { verifyWorkload }, householdId: 'home',
      bindings: [{ operation: id, personId: 'alice', principalId: 'worker', ownerId: 'home', revision: 1 }],
      resolveScope: ({ resource }) => resource });
    const authority = new LocalOperatorAuthority({
      verifyOperator: proof => proof === 'valid',
      checkCliDispatch: request => cliGrant && checkCliDispatch({ dispatch, householdId: 'home', dataRoot: '/data',
        ready: () => true }, request),
    });
    const personal = ['health', 'life'].includes(owner);
    const input = { operation, householdId: 'home', personId: personal ? 'alice' : null, dataRoot: '/data' };
    const refusal = async (proof, code, scenario) => {
      const error = await authority.authorizeCli(input, proof).then(() => null, cause => cause);
      expect(error).toMatchObject({ code });
      record(scenario, error.code);
    };
    await refusal('expired', 'unauthenticated', 'invalid-context');
    expect(verifyWorkload).not.toHaveBeenCalled();
    if (personal) {
      for (const personId of [null, ' ', 'bob']) {
        await expect(authority.authorizeCli({ ...input, personId }, 'valid')).rejects.toThrow();
      }
    }
    const result = await authority.authorizeCli(input, 'valid');
    expect(result).toEqual({ authorized: true });
    expect(verifyWorkload).toHaveBeenCalledWith(expect.objectContaining({
      operation: 'job.run', target: { householdId: 'home', type: 'job.alice', id },
    }));
    record('positive', result.authorized ? 'allow' : 'deny');
    // A negative CLI grant returns false to LocalOperatorAuthority. The
    // separate delegated workload check throws before it can return a boolean.
    verifyWorkload.mockClear();
    cliGrant = false;
    await refusal('valid', 'forbidden', 'denied');
    expect(verifyWorkload).not.toHaveBeenCalled();
    cliGrant = true;
    live = false;
    const revoked = await authority.authorizeCli(input, 'valid').then(() => null, cause => cause);
    expect(revoked).toBeInstanceOf(Error);
    expect(revoked.message).toBe('Job grant unavailable');
    expect(verifyWorkload).toHaveBeenCalled();
    record('unavailable', revoked.message);
  }
  expect([...individual]).toEqual([]);
});
