import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

function requireValid(condition) {
  if (!condition) throw new ApplicationError('Factor unavailable', { code:'forbidden' });
}

export class AccountFactors {
  #pending = new Map();

  constructor({ repository, verifier, directory, origins, clock }) {
    Object.assign(this, { repository, verifier, directory, origins, clock });
  }

  #adult(householdId, accountId) {
    const member = this.directory.forAccount(householdId, accountId);
    requireValid(member?.active && member.ageClass === 'adult'
      && member.householdId === householdId && member.accountId === accountId);
    return member;
  }

  async currentRevision(accountId) {
    const row = this.repository.read(accountId);
    return row.factor ? row.revision : null;
  }

  async issueClaim({ accountId, householdId, recover = false }) {
    const { personId, revision:membershipRevision } = this.#adult(householdId, accountId);
    const row = this.repository.read(accountId);
    requireValid(recover || (!row.factor && row.revision === 0));
    const claim = this.verifier.token();
    const expiresAt = this.clock() + 600000;
    this.repository.replace(accountId, row.version, {
      householdId, personId, membershipRevision, expiresAt, revision:row.revision,
      claim:this.verifier.digest(claim),
    });
    return { claim, expiresAt };
  }

  async begin({ accountId, householdId, origin, method, purpose, browserId, authorization }) {
    const rpId = this.origins.get(origin);
    requireValid(rpId && browserId && ['totp','passkey'].includes(method));
    const now = this.clock();
    for (const [id, item] of this.#pending) if (item.expiresAt <= now) this.#pending.delete(id);
    requireValid(this.#pending.size < 2048);
    let row;
    if (purpose === 'enroll') {
      requireValid(typeof authorization === 'string' && authorization.length === 43);
      row = this.repository.consumeClaim(this.verifier.digest(authorization));
      accountId = row.accountId;
      requireValid(row.householdId === householdId && row.expiresAt > now && !row.factor);
    } else {
      requireValid(['sign-in','step-up'].includes(purpose) && accountId && authorization?.credentialRevision != null);
      row = this.repository.read(accountId);
      requireValid(row.factor?.method === method && (method !== 'passkey' || row.factor.rpId === rpId));
    }
    const member = this.#adult(householdId, accountId);
    const { personId, revision:membershipRevision } = member;
    if (purpose === 'enroll') requireValid(row.personId === personId && row.membershipRevision === membershipRevision);
    else requireValid(authorization.membershipRevision === membershipRevision);
    const scope = { purpose, method, accountId, rpId, origin, browserId, householdId, personId, membershipRevision };
    const { options, challenge } = await this.verifier.begin({ ...scope, factor:row.factor });
    const ceremonyId = this.verifier.token();
    this.#pending.set(ceremonyId, {
      ...scope, challenge, version:row.version, credentialRevision:authorization.credentialRevision,
      expiresAt:Math.min(now + 300000, row.expiresAt ?? Infinity),
    });
    return { ceremonyId, options };
  }

  async finish({ ceremonyId, purpose, browserId, origin, householdId, response }) {
    const item = this.#pending.get(ceremonyId);
    this.#pending.delete(ceremonyId);
    const now = this.clock();
    requireValid(item && item.expiresAt > now && item.origin === origin && item.browserId === browserId
      && item.householdId === householdId && item.purpose === purpose);
    const { accountId, method, membershipRevision, credentialRevision } = item;
    const row = this.repository.read(accountId);
    requireValid(row.version === item.version);
    const factor = await this.verifier.finish({ ...item, factor:row.factor, response, now });
    const member = this.#adult(householdId, accountId);
    requireValid(member.personId === item.personId && member.revision === membershipRevision && this.clock() < item.expiresAt);
    const factorRevision = row.revision + (purpose === 'enroll' ? 1 : 0);
    this.repository.replace(accountId, row.version, { revision:factorRevision, factor });
    return { accountId, householdId, method, membershipRevision, credentialRevision, factorRevision,
      authMethod:method === 'passkey' ? 'passkey' : 'password-totp' };
  }
}
