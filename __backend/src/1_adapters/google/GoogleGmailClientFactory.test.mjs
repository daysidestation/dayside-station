import { describe, expect, it, vi } from 'vitest';
import { GoogleGmailClientFactory } from './GoogleGmailClientFactory.mjs';

class CredentialScope { credentialFor() { return 'refresh'; } }
const make = (address) => {
  const OAuth2 = vi.fn(function OAuth2() { this.setCredentials = vi.fn(); });
  const gmail = vi.fn((options) => options);
  const configService = { getSystemAuth: (_service, key) => key, resolveServiceUrl: () => address };
  return { OAuth2, gmail, factory: new GoogleGmailClientFactory({ configService, CredentialScope, sdk: { auth: { OAuth2 }, gmail } }) };
};

describe('GoogleGmailClientFactory', () => {
  it('uses Google when no address is configured', async () => {
    const { OAuth2, factory } = make(null);
    expect(await factory.create('sample')).not.toHaveProperty('rootUrl');
    expect(OAuth2).toHaveBeenCalledWith('client_id', 'client_secret', 'redirect_uri');
  });

  it('signs in and reads mail at the configured address, never at Google', async () => {
    const { OAuth2, factory } = make('http://mail.example:3181/');
    expect(await factory.create('sample')).toMatchObject({ rootUrl: 'http://mail.example:3181/' });
    expect(OAuth2.mock.calls[0][0].endpoints).toEqual({ oauth2TokenUrl: 'http://mail.example:3181/token' });
  });
});
