import { google } from 'googleapis';
import { CredentialScope } from '../../../../__capabilities/iam/server/public.mjs';

/** Resolves OAuth credentials and constructs an authenticated Gmail SDK client. */
export class GoogleGmailClientFactory {
  constructor({ configService, sdk = google } = {}) {
    if (!configService) throw new Error('GoogleGmailClientFactory requires configService');
    this.configService = configService;
    this.sdk = sdk;
  }

  create = async (username) => {
    const credentials = new CredentialScope({ configService: this.configService, resolvedScope: { personId: username } });
    const refreshToken = credentials.credentialFor({ scope: 'user', ownerId: username, service: 'google', key: 'refresh_token' });
    if (refreshToken.code) throw Object.assign(new Error('Google OAuth credentials not configured'), refreshToken);
    const clientId = this.configService.getSystemAuth('google', 'client_id');
    const clientSecret = this.configService.getSystemAuth('google', 'client_secret');
    const redirectUri = this.configService.getSystemAuth('google', 'redirect_uri');
    if (!(clientId && clientSecret && redirectUri && refreshToken)) {
      throw new Error('Google OAuth credentials not configured');
    }
    const oauth = new this.sdk.auth.OAuth2(clientId, clientSecret, redirectUri);
    oauth.setCredentials({ refresh_token: refreshToken });
    return this.sdk.gmail({ version: 'v1', auth: oauth });
  };
}
