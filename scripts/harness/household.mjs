/**
 * Invented people and one approvals workflow for harness runs: two adults who can sign
 * in, a child who cannot, a daily job, a chat bot and a request type that expires in 20 minutes.
 */
import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { hashPassword } from '#system/auth/password.mjs';

export const JOB = 'calendar-reminders';
const people = [
  { id: 'admin', ageClass: 'adult', roles: ['owner'], type: 'owner', birthyear: 1980, profileRoles: ['sysadmin'] },
  { id: 'parent', ageClass: 'adult', roles: ['member'], type: 'user', birthyear: 1985, profileRoles: ['parent'] },
  { id: 'kid', ageClass: 'child', roles: ['member'], type: 'child', birthyear: 2016, profileRoles: [] },
];

export async function harnessHousehold({ dataDir, write, read }) {
  // One time zone everywhere, so a test's midnight is the house's midnight.
  write('system/config/system.yml', { ...read('system/config/system.yml'), timezone: 'UTC' });
  write('household/household.yml', { ...read('household/household.yml'), users: people.map(person => person.id) });
  mkdirSync(join(dataDir, 'household/auth'), { recursive: true });
  mkdirSync(join(dataDir, 'system/auth/accounts'), { recursive: true });
  for (const { id, type, birthyear, profileRoles, ageClass } of people) {
    mkdirSync(join(dataDir, 'users', id), { recursive: true });
    write(`users/${id}/profile.yml`, { version: '1.0', username: id, household_id: 'default', type, birthyear, roles: profileRoles });
    if (ageClass === 'adult') {
      // Nobody knows this password. Runs sign people in through the harness instead.
      write(`system/auth/accounts/${id}.yml`, { schema: 'installation-account/v1', accountId: id, enrollmentId: null, revision: 1,
        passwordDigest: await hashPassword(randomBytes(32).toString('hex')) });
    }
  }
  write('household/auth/memberships.yml', { schema: 'household-memberships/v1', householdId: 'default', revision: 1,
    members: people.map(({ id, ageClass, roles }) => ({ householdId: 'default', personId: id, storageKey: id, ageClass, roles, groups: [],
      accountId: ageClass === 'adult' ? id : null, alias: ageClass === 'adult' ? id : null, active: true, revision: 1 })) });

  // A chat bot, so a run can send it a message. Its AI and its replies are captured.
  write('system/config/bots.yml', { nutribot: { telegram: { bot_id: '1', secret_token: randomBytes(16).toString('hex') } } });
  write('system/auth/openai.yml', { api_key: randomBytes(16).toString('hex') });
  write('system/config/jobs.yml', [{ id: JOB, module: JOB, schedule: '5 0 * * *', enabled: true }]);
  await bindJob(dataDir, write);

  mkdirSync(join(dataDir, 'household/state-gates'), { recursive: true });
  write('household/state-gates/approvals.yml', {
    schema: 'dayside.approvals/v1',
    approver_groups: { parents: ['admin', 'parent'] },
    request_types: { 'piano.extra-game-time': {
      label: 'play piano games', entitlement: 'piano.games', claim_type: 'approvals.piano-games.granted',
      subjects: ['kid'], requesters: ['piano'], approvers: 'parents', quorum: 1, tier: 'low', requires_unlock: true,
      expires_after: 'PT20M', on_expiry: 'deny', limits: { open_per_subject: 1, per_day: 3 }, deny_message: 'optional',
      conditions: { default_terms: { minutes: 15 }, presets: [{ id: '15m', label: '15 min', terms: { minutes: 15 } }],
        custom: ['minutes'], minutes: { min: 5, max: 60 } },
    } },
  });
}

/** Jobs of a household with scoped sessions run under a credential of their own. */
async function bindJob(dataDir, write) {
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ householdIds: () => ['default'],
      dataService: { household: { resolvePath: file => join(dataDir, 'household', file) } } }),
    secrets: new NodeServiceCredentialSecrets(), now: Date.now, runManagementAuthorized: (_request, issue) => issue(),
  });
  const { credential } = await registry.issue({
    ctx: { householdId: 'default' }, householdId: 'default', credentialId: 'jobs', kind: 'service', id: 'job-runner', usages: ['job'],
    grants: [{ id: 'run-' + JOB, action: 'job.run', scope: 'resource', effect: 'allow',
      grantee: { kind: 'service', id: 'job-runner' }, resource: { type: 'job.admin', id: JOB } }],
  });
  write('system/auth/dayside.yml', { jobs: [
    { operation: JOB, principalId: 'job-runner', ownerId: 'default', personId: 'admin', revision: 1, credential },
  ] });
}
