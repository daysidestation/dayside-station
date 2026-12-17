/** Household/configuration projection for NutriBot's Telegram conversation identity. */
export class TelegramNutribotIdentity {
  constructor({ configService, userIdentityService } = {}) {
    if (!configService || !userIdentityService?.resolvePlatformId) {
      throw new Error('TelegramNutribotIdentity requires configService and userIdentityService');
    }
    this.configService = configService;
    this.userIdentityService = userIdentityService;
  }

  defaultUserId() {
    return null;
  }

  conversationIdFor(userId) {
    if (!userId) return null;
    const botId = this.configService.getSystemConfig('bots')?.nutribot?.telegram?.bot_id;
    const platformId = this.userIdentityService.resolvePlatformId('telegram', userId);
    return botId && platformId ? `telegram:b${botId}_c${platformId}` : null;
  }
}

export default TelegramNutribotIdentity;

// A linked sender never falls through to the legacy resolver, even when
// the bot changed, the link is ambiguous or sponsorship was disabled.
export function createMealRoute({ runtime, configService, userIdentityService }) {
  return subject => {
    const recipients = runtime.telegramRecipients;
    if (recipients.resolveConversation(subject)) return 'sponsored';
    if (recipients.reservedSender(subject.senderId)) return null;
    const key = userIdentityService.resolveUsername('telegram', subject.senderId);
    if (!key) return null;
    const primary = configService.getDefaultHouseholdId();
    const roster = configService.getHouseholdUsers(primary);
    if (!roster.some(row => (typeof row === 'string' ? row : row.username ?? row.userId ?? row.id) === key)) return null;
    if (runtime.registry.enrolled()) {
      const member = runtime.directory.storageOwner(primary, key);
      if (!member?.active || runtime.homeOf(member.personId) !== primary) return null;
    }
    return 'legacy';
  };
}

export function createSponsoredMeals({ CredentialScope, runtime, configService, analyze, recordUsage }) {
  const pending = new Set();
  const recipients = runtime.telegramRecipients;
  return async (subject, messageId, text) => {
    const identity = recipients.resolveConversation(subject);
    if (!identity || !text) return;
    const { homeId: householdId, personId, accountId } = identity;
    const current = () => {
      const linked = recipients.resolveConversation(subject);
      const member = runtime.directory.member(householdId, personId);
      return linked?.homeId === householdId && linked.personId === personId && linked.accountId === accountId
        && runtime.routes.enabledFor({ householdId }) && runtime.homeOf(personId) === householdId
        && member?.active && member.accountId === accountId && member.ageClass === 'adult';
    };
    if (!current()) return;
    if (text.startsWith('/')) {
      const invite = /^\/start ([\w-]+\.[\w-]+|[a-f0-9]{64})$/.exec(text);
      if (invite) await runtime.routes.enrollment.acceptLinkedInvite({ householdId, secret: invite[1] }, recipients.proofFor(subject));
      return;
    }
    const entitled = () => runtime.provisioning.sharedFor(householdId, 'openai');
    const revalidate = () => current() && recipients.enrolled(subject, runtime.accounts.credentialFor(accountId)) && entitled();
    if (!revalidate()) return;
    const action = 'nutrition.write';
    const path = `nutrition/telegram/${subject.botId}-${subject.conversationId}-${messageId}`;
    if (pending.has(path)) return;
    pending.add(path);
    try {
      const ctx = { householdId, actor: { kind: 'account', id: accountId }, surface: 'service',
        evidence: [{ kind: 'session', ref: 'telegram', expiresAt: Date.now() + 120000 }] };
      const resource = { type: 'person', id: personId, householdId, ownerId: personId };
      const authorized = effect => runtime.accessService.runAuthorized({ ctx, action, resource, revalidate }, effect);
      await authorized(async () => {
        const store = runtime.personData.personalStore(identity, action);
        if (store.readEntry(path).found) return;
        const credentials = new CredentialScope({
          readSystem: (service, key) => configService.getSystemAuth(service, key),
          entitled,
          resolvedScope: { ...identity, actingId: householdId, ownerId: householdId } });
        const key = credentials.credentialFor({ scope: 'system', ownerId: householdId, service: 'openai', key: 'api_key' });
        if (typeof key !== 'string') return;
        const analysis = await analyze(key, text);
        recordUsage({ householdId, service: 'openai', at: Date.now() });
        await authorized(() => {
          if (!store.readEntry(path).found) store.write(path, { text, analysis, at: Date.now() });
        });
      });
    } finally {
      pending.delete(path);
    }
  };
}
