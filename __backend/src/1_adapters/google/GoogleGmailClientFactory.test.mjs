import { describe, expect, it, vi } from 'vitest';
import { GoogleGmailClientFactory } from './GoogleGmailClientFactory.mjs';

// All three modules load at server startup. They need only the mail and calendar clients.
vi.mock('googleapis', () => { throw new Error('The full Google SDK should not load during startup'); });

class CredentialScope { credentialFor() { return 'refresh'; } }
const make = (address) => {
  const OAuth2 = vi.fn(function OAuth2() { this.setCredentials = vi.fn(); });
  const gmail = vi.fn((options) => options);
  const configService = { getSystemAuth: (_service, key) => key, resolveServiceUrl: () => address };
  return { OAuth2, gmail, factory: new GoogleGmailClientFactory({ configService, CredentialScope, sdk: { auth: { OAuth2 }, gmail } }) };
};

describe('GoogleGmailClientFactory', () => {
  it('loads both harvesters and configures the real Gmail client without contacting a provider', async () => {
    await import('../harvester/communication/GmailHarvester.mjs');
    await import('../harvester/communication/GCalHarvester.mjs');
    const configService = { getSystemAuth: (_service, key) => key, resolveServiceUrl: () => 'https://mail.example' };
    const client = await new GoogleGmailClientFactory({ configService, CredentialScope }).create('sample');
    expect(client.users.messages.list).toBeTypeOf('function');
    expect(client.context._options.rootUrl).toBe('https://mail.example/');
    expect(client.context._options.auth.credentials.refresh_token).toBe('refresh');
  });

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
