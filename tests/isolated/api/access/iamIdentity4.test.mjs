// @vitest-environment node
import { resolveScope } from '#domains/access/services/HouseholdResolution.mjs';
import { vi } from 'vitest';
import { ConfigService } from '#system/config/ConfigService.mjs';
import { GoogleGmailClientFactory } from '../../../../__backend/src/1_adapters/google/GoogleGmailClientFactory.mjs';
import { TelegramNutribotIdentity } from '../../../../__app_modules/wellness/nutribot/server/adapters/TelegramNutribotIdentity.mjs';

const google = { auth: { OAuth2: vi.fn(function () {
  this.setCredentials = vi.fn();
}) }, gmail: vi.fn() };

it('Select credentials explicitly', async () => {
  const configService = new ConfigService({}, {
    getSystemAuth: vi.fn(() => 'configured'),
    getUserAuth: vi.fn(),
    getHouseholdAuth: vi.fn(),
  });
  const head = vi.spyOn(configService, 'getHeadOfHousehold').mockReturnValue('primary');
  const identity = new TelegramNutribotIdentity({ configService, userIdentityService: { resolvePlatformId: vi.fn() } });
  const gmail = new GoogleGmailClientFactory({ configService, sdk: google });
  const missing = await gmail.create('secondary').catch(error => error);
  expect(identity.defaultUserId()).toBeNull();
  expect([missing.code, google.gmail.mock.calls.length, head.mock.calls.length]).toEqual(['credential_unavailable', 0, 0]);
  expect(configService.getUserAuth('google')).toBeNull();
  expect(await configService.getUserAuthFresh('google')).toBeNull();
  expect(configService.getHouseholdAuth('plex')).toBeNull();
  expect(() => configService.setUserAuth('google', {})).toThrow(/username/);
  expect(() => configService.setHouseholdAuth('plex', {})).toThrow(/householdId/);
  expect(head).not.toHaveBeenCalled();
  vi.spyOn(configService, 'getUserAuth').mockReturnValue({ refresh_token: 'synthetic' });
  await gmail.create('secondary');
  expect(configService.getUserAuth).toHaveBeenCalledWith('google', 'secondary');
  expect(google.gmail).toHaveBeenCalledTimes(1);
});

it('allows sponsored AI for an entitled secondary household only', async () => {
  const { CredentialScope } = await import('../../../../__capabilities/iam/server/public.mjs');
  const configService = { getSystemAuth: vi.fn(() => 'available') };
  const credentials = new CredentialScope({ configService,
    resolvedScope: resolveScope({ origin: 'second', actorId: 'sam' }, id => id === 'sam' ? 'second' : null),
    entitled: ({ ownerId, service, key }) => ownerId === 'second' && service === 'ai' && key === 'api_key',
  });
  const request = { scope: 'system', ownerId: 'second', service: 'ai', key: 'api_key' };
  expect(credentials.credentialFor(request)).toBe('available');
  for (const override of [{ ownerId: 'primary' }, { service: 'other' }, { key: 'refresh_token' }]) {
    expect(credentials.credentialFor({ ...request, ...override }).code).toBe('credential_unavailable');
  }
  expect(configService.getSystemAuth).toHaveBeenCalledTimes(1);
});

it('requires an explicit shopping owner before looking up defaults or calling Gmail', async () => {
  const { HarvesterService } = await import('#apps/harvester/HarvesterService.mjs');
  const { ShoppingHarvester } = await import('#adapters/harvester/finance/ShoppingHarvester.mjs');
  const head = vi.fn(() => 'primary');
  const gmail = vi.fn().mockRejectedValue(new Error('unexpected provider call'));
  const service = new HarvesterService({ resolveDefaultUserId: head, logger: {} });
  service.register(new ShoppingHarvester({ gmailClientFactory: gmail, aiGateway: {}, lifelogStore: {}, logger: {} }));
  for (const owner of [undefined, '', '  ']) {
    await expect(service.harvest('shopping', owner)).rejects.toThrow(/username/);
  }
  expect(head).not.toHaveBeenCalled();
  expect(gmail).not.toHaveBeenCalled();
});

it('binds shopping HTTP calls to the verified person and rejects overrides', async () => {
  const { default: express } = await import('express');
  const { default: request } = await import('supertest');
  const { createHarvestRouter } = await import('../../../../__backend/src/4_api/v1/routers/harvest.mjs');
  const head = vi.fn(() => 'primary');
  const harvest = vi.fn(async () => ({}));
  const app = express();
  let scope;
  app.use((req, res, next) => { req.scope = scope; next(); });
  app.use(createHarvestRouter({
    harvesterService: { has: () => true, harvest, describeFailure: () => null },
    principalResolver: { resolve: head }, requestIds: { next: () => 'request' },
    deadline: { run: value => value }, timeoutPolicy: () => 100, logger: {},
  }));
  await request(app).get('/shopping').expect(403);
  scope = resolveScope({ origin: 'second', actorId: 'sam' }, () => 'second');
  await request(app).get('/shopping?user=primary').expect(403);
  expect(harvest).not.toHaveBeenCalled();
  await request(app).get('/shopping').expect(200);
  expect(harvest).toHaveBeenCalledWith('shopping', 'sam', {});
  expect(head).not.toHaveBeenCalled();
});

it('allows legacy credential reads only after composition selects the sole household', async () => {
  const households = { home: { head: 'alex' } };
  const credentials = {
    getHouseholdAuth: vi.fn(() => ({ token: 'legacy-fixture' })),
    getUserAuth: vi.fn(() => ({ token: 'person-fixture' })),
    readUserAuthFresh: vi.fn(async () => ({ token: 'fresh-fixture' })),
  };
  const single = new ConfigService({ households }, credentials);
  expect(single.getHouseholdAuth('dayside-android')).toBeNull();
  single.setLegacyCredentialHousehold('home');
  expect(single.getHouseholdAuth('dayside-android').token).toBe('legacy-fixture');
  expect(credentials.getHouseholdAuth).toHaveBeenCalledWith('home', 'dayside-android');
  expect(single.getUserAuth('payroll').token).toBe('person-fixture');
  expect(credentials.getUserAuth).toHaveBeenCalledWith('alex', 'payroll');
  expect((await single.getUserAuthFresh('payroll')).token).toBe('fresh-fixture');
  single.setLegacyCredentialHousehold(undefined);
  expect(single.getHouseholdAuth('dayside-android')).toBeNull();
  const multi = new ConfigService({ households: { ...households, other: { head: 'sam' } } }, credentials);
  multi.setLegacyCredentialHousehold('home');
  expect(multi.getHouseholdAuth('dayside-android')).toBeNull();
  expect(multi.getUserAuth('payroll')).toBeNull();
  expect(await multi.getUserAuthFresh('payroll')).toBeNull();
});
