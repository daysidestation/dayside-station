const unavailable = Object.freeze({ code: 'credential_unavailable' });
const named = value => typeof value === 'string' && value.trim() !== '';

/** Bind to the server's resolved identity and live installation entitlement check. */
export class CredentialScope {
  constructor({ readUser, readHousehold, readSystem, resolvedScope, entitled }) {
    this.readUser = readUser;
    this.readHousehold = readHousehold;
    this.readSystem = readSystem;
    this.identity = resolvedScope;
    this.entitled = entitled;
  }

  credentialFor({ scope, ownerId, service, key }) {
    if (![ownerId, service, key].every(named)) return unavailable;
    let value;
    if (scope === 'user' && ownerId === this.identity?.personId) {
      value = this.readUser?.(service, ownerId, key);
    } else if (ownerId === this.identity?.ownerId && ownerId === this.identity.actingId) {
      if (scope === 'household') {
        value = this.readHousehold?.(service, ownerId, key);
      } else if (scope === 'system' && key !== 'refresh_token' &&
                 this.entitled?.({ ownerId, service, key }) === true) {
        value = this.readSystem?.(service, key);
      }
    }
    return named(value) ? value : unavailable;
  }
}
