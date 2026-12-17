const unavailable = Object.freeze({ code: 'credential_unavailable' });
const named = value => typeof value === 'string' && value.trim() !== '';

/** Bind to the server's resolved identity and live installation entitlement check. */
export class CredentialScope {
  constructor({ configService, resolvedScope, entitled }) {
    this.config = configService;
    this.identity = resolvedScope;
    this.entitled = entitled;
  }

  credentialFor({ scope, ownerId, service, key }) {
    if (![ownerId, service, key].every(named)) return unavailable;
    let value;
    if (scope === 'user' && ownerId === this.identity?.personId) {
      value = this.config.getUserAuth(service, ownerId)?.[key];
    } else if (ownerId === this.identity?.ownerId && ownerId === this.identity.actingId) {
      if (scope === 'household') {
        value = this.config.getHouseholdAuth(service, ownerId)?.[key];
      } else if (scope === 'system' && key !== 'refresh_token' &&
                 this.entitled?.({ ownerId, service, key }) === true) {
        value = this.config.getSystemAuth(service, key);
      }
    }
    return named(value) ? value : unavailable;
  }
}
