import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { DataServiceAuthSessionStore } from '#adapters/auth/DataServiceAuthSessionStore.mjs';
import { createAccountFactors } from '#composition/access/accountFactors.mjs';
import { createMembershipRuntime } from '#composition/access/memberships.mjs';

const { TOTP, Secret } = createRequire(new URL('../../../__backend/src/app.mjs', import.meta.url))('otpauth');

// The public listener is closed before promotion. Complete the factor
// ceremony locally against the same imported membership and SQLite database.
export async function rehearseRecovery(env, cli, owner, rememberClaim) {
  const data = env.DAYSIDE_DATA_PATH;
  const configService = {
    getDataDir: () => data,
    getDefaultHouseholdId: () => 'default',
    getAllHouseholdIds: () => ['default', 'east'],
    householdExists: id => ['default', 'east'].includes(id),
    getHouseholdPath: (path, id) => join(data, id === 'default' ? 'household' : 'household-east', path),
  };
  const dataService = new DataService({ configService });
  const { directory } = createMembershipRuntime({ configService, dataService });
  const householdId = 'default';
  const member = directory.member(householdId, 'admin');
  const claim = cli('factor-enrollment', ...owner);
  if (claim.exit || !member) return { passed: false, stage: 'enrollment', refusal: claim.refusal };
  const factors = createAccountFactors({
    config: dataService.system.read('config/auth').iam.factors, directory, dataRoot: data,
  });
  const ceremony = { householdId, method: 'totp', browserId: 'local-owner', origin: 'https://default.test', purpose: 'enroll' };
  const setup = await factors.begin({ ...ceremony, authorization: claim.value.claim });
  const otp = new TOTP({ secret: Secret.fromBase32(setup.options.secret) });
  await factors.finish({ ...ceremony, ceremonyId: setup.ceremonyId, response: otp.generate() });
  const bootstrap = cli('bootstrap-installation-owner', ...owner);
  if (bootstrap.exit) return { passed: false, stage: 'bootstrap', refusal: bootstrap.refusal };
  const sessions = new DataServiceAuthSessionStore({ dataService, logger: {} });
  const scope = { householdId, accountId: member.accountId };
  const { id: sid } = sessions.create({ ...scope, username: member.alias, membershipRevision: member.revision });
  const current = () => Boolean(sessions.resolve({ ...scope, sid }));
  const original = readFileSync(env.DAYSIDE_RECOVERY_KEY_FILE);
  const replayFile = join(env.HOME, 'private', 'old-recovery');
  writeFileSync(replayFile, original, { mode: 0o600, flag: 'wx' });
  const before = current();
  const recovery = cli('recover-owner', ...owner);
  const revoked = before && !current();
  const dataAccessRefused = recovery.value?.canReadRecords === false;
  const lifetime = recovery.value?.expiresAt - Date.now();
  const bounded = lifetime > 0 && lifetime <= 600000;
  const currentFile = env.DAYSIDE_RECOVERY_KEY_FILE;
  env.DAYSIDE_RECOVERY_KEY_FILE = replayFile;
  const replay = cli('recover-owner', ...owner);
  env.DAYSIDE_RECOVERY_KEY_FILE = currentFile;
  if (recovery.exit === 0) rememberClaim(recovery.value.secret);
  const replayDenied = [401, 403].includes(replay.refusal?.status);
  return { bootstrapExit: bootstrap.exit, exit: recovery.exit, refusal: recovery.refusal,
    dataAccessRefused, revoked, bounded, replayDenied,
    passed: recovery.exit === 0 && dataAccessRefused && revoked && bounded && replayDenied };
}
