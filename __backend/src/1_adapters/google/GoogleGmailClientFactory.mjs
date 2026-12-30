import google from '@googleapis/gmail';

/**
 * Resolves OAuth credentials and constructs an authenticated Gmail SDK client.
 * A `gmail` address in services.yml replaces Google's, for sign-in and mail alike.
 */
export class GoogleGmailClientFactory {
  constructor({ configService, CredentialScope, sdk = google } = {}) {
    if (!configService || !CredentialScope) throw new Error('GoogleGmailClientFactory requires configService and CredentialScope');
    this.configService = configService;
    this.CredentialScope = CredentialScope;
    this.sdk = sdk;
  }

  create = async (username) => {
    const credentials = new this.CredentialScope({
      readUser: (service, ownerId, key) => this.configService.getUserAuth(service, ownerId)?.[key],
      resolvedScope: { personId: username },
    });
    const refreshToken = credentials.credentialFor({ scope: 'user', ownerId: username, service: 'google', key: 'refresh_token' });
    if (refreshToken.code) throw Object.assign(new Error('Google OAuth credentials not configured'), refreshToken);
    const clientId = this.configService.getSystemAuth('google', 'client_id');
    const clientSecret = this.configService.getSystemAuth('google', 'client_secret');
    const redirectUri = this.configService.getSystemAuth('google', 'redirect_uri');
    if (!(clientId && clientSecret && redirectUri && refreshToken)) {
      throw new Error('Google OAuth credentials not configured');
    }
    const address = this.configService.resolveServiceUrl?.('gmail')?.replace(/\/+$/, '');
    const oauth = address
      ? new this.sdk.auth.OAuth2({ clientId, clientSecret, redirectUri, endpoints: { oauth2TokenUrl: `${address}/token` } })
      : new this.sdk.auth.OAuth2(clientId, clientSecret, redirectUri);
    oauth.setCredentials({ refresh_token: refreshToken });
    return this.sdk.gmail({ version: 'v1', auth: oauth, ...(address ? { rootUrl: `${address}/` } : {}) });
  };
}
