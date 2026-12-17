// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { createBotWebhookHandler } from '#adapters/telegram/createBotWebhookHandler.mjs';
import { createTelegramRecipients } from '#adapters/messaging/TelegramIdentityAdapter.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { ScopedPersonData } from '#adapters/auth/ScopedPersonData.mjs';
import { AccountEnrollments } from '#apps/auth/AccountEnrollments.mjs';
import { CredentialScope, Provisioning } from '../../../../__capabilities/iam/server/public.mjs';
import { createMealRoute, createSponsoredMeals } from '../../../../__app_modules/wellness/nutribot/server/adapters/TelegramNutribotIdentity.mjs';

it('Route sponsored Telegram meals', async () => {
  const link = { botId: '123', senderId: '42', conversationId: '42', householdId: 'second', personId: 'friend', accountId: 'account' };
  const recipients = createTelegramRecipients(() => [link]);
  const rows = new Map();
  const usage = [];
  let shared = true;
  const analyze = vi.fn(async () => 'fruit');
  const friend = { ...link, active: true, ageClass: 'adult', roles: ['member'], revision: 1, storageKey: 'friend' };
  const issuer = { ...friend, roles: ['owner'], accountId: 'issuer', personId: 'issuer' };
  const directory = {
    member: (home, id) => home === 'second' && id === 'friend' ? friend : null,
    forAccount: (home, id) => home === 'second' && [friend, issuer].find(row => row.accountId === id),
    forLogin: () => friend,
  };
  let credential;
  let invites = [];
  const accounts = {
    credentialFor: () => credential,
    replaceCredential: (_, revision, next) => credential = { ...next, revision: revision + 1 },
  };
  const enrollment = new AccountEnrollments({
    accounts, memberships: directory, clock: Date.now, id: () => 'invite',
    authentication: { createInviteToken: () => 'token', hashSecret: value => value, verifySecret: (value, hash) => value === hash },
    verifyRecipient: recipients.verifyRecipient, store: { read: () => invites, write: (_, next) => { invites = next; } },
  });
  const invite = await enrollment.issueInvite({ householdId: 'second', invitedBy: 'issuer', loginName: 'friend', channel: 'telegram' });
  await expect(enrollment.acceptLinkedInvite({ householdId: 'second', secret: invite.secret }, link)).rejects.toThrow();
  const policies = { read: () => ({ revision: 1, grants: foundationGrants() }) };
  const runtime = {
    telegramRecipients: recipients,
    routes: { enabledFor: () => true, enrollment },
    homeOf: () => 'second',
    directory, accounts,
    accessService: new AccessService({ catalog: createFoundationActionCatalog(), memberships: directory, clock: Date.now, policies }),
    provisioning: new Provisioning({ ceilings: () => ({ openai: ['shared'] }),
      delegation: { snapshot: () => ({ homes: [{ householdId: 'second' }], integrations: [{ householdId: 'second', service: 'openai', mode: shared ? 'shared' : 'disabled' }] }) } }),
    personData: new ScopedPersonData({ directory, ownsStorageKey: (id, key) => id === 'second' && key === 'friend',
      userData: {
        readStrictEntry: path => ({ found: rows.has(path) }),
        writeAtomic: (path, value, personId) => rows.set(path, { personId, value }),
      } }),
  };
  const sponsoredMeals = createSponsoredMeals({ CredentialScope, runtime, configService: { getSystemAuth: () => 'synthetic' },
    analyze, recordUsage: row => usage.push(row) });
  const legacy = vi.fn();
  const send = (id, sender = 42, chat = sender, botId = '123', secret = 'test', text = 'apple') =>
    createBotWebhookHandler({ botName: 'nutribot', botId, parser: {}, inputRouter: { route: legacy },
      sponsoredMeals, secretToken: 'test', logger: {} })({
      get: () => secret, body: { update_id: id, message: { message_id: id, from: { id: sender, username: 'owner' },
        chat: { type: 'private', id: chat }, text } },
    }, { sendStatus: status => status });
  expect(await send(1,42,42,'123','bad')).toBe(403);
  await send(2,43);
  await send(10);
  await send(3,42,43);
  await send(4,42,42,'124');
  expect(analyze).not.toHaveBeenCalled();
  await send(5,42,42,'123','test','/start invite.token');
  expect(invites[0].status).toBe('consumed');
  expect(credential.passwordDigest).toBeNull();
  await Promise.all([send(6), send(6)]);
  await send(6);
  await send(2,43);
  await send(3,42,43);
  await send(4,42,42,'124');
  link.senderId = link.conversationId = '43';
  await send(8,43);
  link.senderId = link.conversationId = '42';
  shared = false;
  await send(7);
  expect([...rows.values()].map(row => row.personId)).toEqual(['friend']);
  expect(analyze).toHaveBeenCalledOnce();
  expect(usage).toHaveLength(1);
  expect(JSON.stringify(usage)).not.toContain('apple');
  expect(legacy).not.toHaveBeenCalled();
});

import { createHash, randomBytes } from 'node:crypto';

it('enrolls a sole member once from a recipient-bound installation invite without granting a password or role', async () => {
  const token = randomBytes(32).toString('hex');
  const digest = createHash('sha256').update(token).digest('hex');
  const link = { botId: '12', senderId: '21', conversationId: '21', householdId: 'solo', accountId: 'a', personId: 'p',
    inviteDigest: digest, expiresAt: 200 };
  const recipients = createTelegramRecipients(() => [link]);
  let credential;
  let now = 201;
  const member = { ...link, active: true, roles: ['member'], ageClass: 'adult' };
  const enrollment = new AccountEnrollments({
    memberships: { forAccount: () => member }, clock: () => now,
    verifyRecipient: recipients.verifyRecipient,
    accounts: { credentialFor: () => credential, replaceCredential: (_, rev, value) => credential = { ...value, revision: rev + 1 } },
  });
  const accept = (subject, code = token) => enrollment.acceptLinkedInvite({ householdId: 'solo', secret: code }, recipients.proofFor(subject));
  await expect(accept(link)).rejects.toThrow();
  now = 100;
  await expect(accept({ ...link, senderId: '22' })).rejects.toThrow();
  await expect(accept(link, randomBytes(32).toString('hex'))).rejects.toThrow();
  member.roles.push('admin');
  await expect(accept(link)).rejects.toThrow();
  member.roles.pop();
  await expect(accept(link)).resolves.toBe('a');
  expect(credential).toMatchObject({ passwordDigest: null, revision: 1 });
  expect(member.roles).toEqual(['member']);
  await expect(accept(link)).rejects.toThrow();
});

import { TelegramWebhookParser } from '#adapters/telegram/TelegramWebhookParser.mjs';

it('keeps verified primary meals and callbacks separate from sponsored senders', async () => {
  const link = { botId: '123', senderId: '42', conversationId: '42', householdId: 'solo', personId: 'friend', accountId: 'a' };
  const runtime = {
    telegramRecipients: createTelegramRecipients(() => [link]),
    registry: { enrolled: () => true },
    directory: { storageOwner: (home, key) => home === 'primary' && key === 'alex' ? { active: true, personId: 'alex' } : null },
    homeOf: () => 'primary',
  };
  const configService = { getDefaultHouseholdId: () => 'primary', getHouseholdUsers: () => ['alex', 'friend'] };
  const userIdentityService = { resolveUsername: (_, id) => ({ 41: 'alex', 42: 'alex', 43: 'friend' })[id] };
  const route = vi.fn();
  const answerCallback = vi.fn();
  const sponsoredMeals = vi.fn();
  const handler = createBotWebhookHandler({
    botName: 'nutribot', botId: '123', secretToken: 'test', parser: new TelegramWebhookParser({ botId: '123' }),
    inputRouter: { route }, gateway: { answerCallback }, logger: {}, sponsoredMeals,
    mealRoute: createMealRoute({ runtime, configService, userIdentityService }),
  });
  const send = async (id, payload, chat = id) => {
    const from = { id, username: 'alex' };
    const message = { message_id: 3, from, chat: { id: chat, type: 'private' }, ...payload };
    const body = payload.data ? { callback_query: { id: 'cb', from, message: { ...message, from: { id: 123, is_bot: true } }, data: payload.data } } : { message };
    await handler({ body, get: () => 'test' }, { sendStatus: status => status });
  };
  for (const id of [41, 42, 43, 44]) {
    await send(id, { photo: [{ file_id: 'photo' }] });
    await send(id, { voice: { file_id: 'audio' } });
    await send(id, { data: 'confirm' });
    await send(id, { text: 'apple' });
  }
  await send(41, { data: 'confirm' }, 42);
  expect(route.mock.calls.map(([event]) => [event.type, event.platformUserId])).toEqual(
    ['image', 'voice', 'callback', 'text'].map(type => [type, '41']));
  expect(answerCallback).toHaveBeenCalledOnce();
  expect(sponsoredMeals).toHaveBeenCalledOnce();
  expect(sponsoredMeals.mock.calls[0][0].senderId).toBe('42');
});
