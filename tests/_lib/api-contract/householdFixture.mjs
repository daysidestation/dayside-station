import express from 'express';
import { createRequire } from 'node:module';
import request from 'supertest';
import { expect } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { HouseholdAdminService } from '#apps/admin/HouseholdAdminService.mjs';
import { DeviceReportService } from '#apps/devices/services/DeviceReportService.mjs';
import { HardwareNames } from '#apps/devices/services/HardwareNames.mjs';
import { DeviceRemoteAdministrationService } from '#apps/admin/DeviceRemoteAdministrationService.mjs';
import { ConfigUserDirectory } from '#adapters/identity/ConfigUserDirectory.mjs';
import { createHouseholdRouter } from '#api/v1/routers/household.mjs';
import { createAdminHouseholdRouter } from '#api/v1/routers/admin/household.mjs';
import { createAdminDeviceRemoteRouter } from '#api/v1/routers/admin/device-remote.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';

const actions = ['household.read', 'admin.roster.read', 'admin.roster.write', 'admin.profile.read', 'admin.profile.write',
  'installation.devices.read', 'installation.devices.write', 'installation.console.read', 'installation.console.write',
  'admin.hardware-names.read', 'admin.hardware-names.write'];
const clone = structuredClone;

export async function householdFixture() {
  const members = ['owner', 'admin', 'member', 'new-member', 'removed'].map(id => ({
    householdId: 'home', personId: id, storageKey: id, accountId: id, active: id !== 'removed', ageClass: 'adult',
    roles: id === 'owner' ? ['owner', 'admin'] : id === 'admin' ? ['admin'] : ['member'],
  }));
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } });
  let household = { name: 'Fixture', household_id: 'home', head: 'owner', apps: ['home'], users: ['owner', 'member', 'removed'] };
  let devices = { tablet: { type: 'android', name: 'Fixture tablet' }, bare: null };
  const profiles = new Map(household.users.map(username => [username, { version: '1.0', username, household_id: 'home', display_name: username }]));
  const writes = [];
  const configStore = {
    readHousehold: () => clone(household), writeHousehold: value => { writes.push('household'); household = clone(value); },
    readMemberProfile: id => clone(profiles.get(id) ?? null), writeMemberProfile: (id, value) => { writes.push(id); profiles.set(id, clone(value)); },
    readMemberLogin: id => id === 'member' ? { password_hash: 'fixture-hash', invited_by: 'owner' } : null,
    readDevices: () => clone(devices), writeDevices: value => { writes.push('devices'); devices = clone(value); },
  };
  const service = new HouseholdAdminService({ configStore, logger: {} });
  const userService = new ConfigUserDirectory({ getHouseholdUsers: () => household.users, getUserProfile: id => profiles.get(id) }, { logger: {} });
  let savedNames = { names: { 'usb:0fcf:1008:aaaabbbbcccc': { name: 'Spare receiver' } } };
  const reports = new DeviceReportService({ scheduler: { after: () => () => {} } });
  const hardwareNames = new HardwareNames({ reports, store: {
    read: () => clone(savedNames), update: (_home, change) => { writes.push('hardware-names'); savedNames = clone(change(savedNames)); } } });
  reports.receive('den-tv', { householdId: 'home', report: { protocol: 'device-report.v1', build: { id: 'fixture' },
    hardware: { schema: 'hardware.v1', revision: 'boot.1', ageMs: 0,
      roles: [{ id: 'ant', kind: 'ant-receiver', expected: 1, usable: 1, state: 'ready' }],
      slots: [{ id: 'ant-a', role: 'ant', label: 'Receiver A', serial: 'raw-serial', key: 'usb:0fcf:1009:0a1b2c3d4e5f',
        presence: 'present', binding: 'open', function: 'scanning' }] } } });
  const catalog = new ActionCatalog([]);
  const grants = [];
  const state = { actor: 'owner', current: true, household: 'home', installationOwner: true, idle: true };
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => state.current },
    sessionStore: { resolve: () => state.current }, accessService: new AccessService({ catalog, memberships: directory,
      installationAuthority: { rolesFor: id => id === 'owner' && state.installationOwner ? ['installation-owner', 'installation-admin'] : [] },
      clock: () => 1, audit: () => true, policies: { read: scope => ({ householdId: scope, revision: 1, grants }) } }) };
  const effects = [];
  let session = null;
  let level = 50;
  const settings = () => [
    { key: 'display.brightness', type: 'integer', value: level },
    { key: 'control.token', type: 'string', value: 'fixture-secret' },
    { key: 'webview.startUrl', type: 'string', value: 'https://fixture.example' },
  ];
  const assertDevice = id => {
    if (id !== 'tablet') throw Object.assign(new Error('Device not found'), { code: 'DEVICE_NOT_FOUND' });
  };
  const remote = new DeviceRemoteAdministrationService({ logger: {}, clock: () => 1000, readHouseholdMembers: () => household.users,
    checkDeviceIdle: async () => ({ gameOnScreen: !state.idle, childActive: false }),
    gateway: {
      readStatus: async id => { assertDevice(id); return { provider: 'dayside-android', device: { id, type: 'android', name: 'Fixture tablet', address: 'fixture.example:8780' }, summary: { screenOn: true, brightness: level }, details: {}, actions: ['set-brightness', 'refresh'] }; },
      captureScreenshot: async id => { assertDevice(id); effects.push({ screenshot: id }); return { contentType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp9sAAAAASUVORK5CYII=', 'base64'), capturedAt: '2026-11-25T20:00:00.000Z' }; },
      readTypedSettings: async id => { assertDevice(id); return settings(); },
      writeSetting: async (id, key, value) => { assertDevice(id); effects.push({ id, key, value }); level = value; },
      executeAction: async (id, action, params) => { assertDevice(id); effects.push({ id, action, params }); return { ok: true }; },
      readSession: async id => { assertDevice(id); return { active: !!session, session }; },
      startSession: async (id, value) => { assertDevice(id); effects.push({ id, start: value }); session = { ...value, remainingMs: value.durationMs, startedAt: 1000 }; return session; },
      endSession: async (id, value) => { assertDevice(id); effects.push({ id, end: value }); session = null; },
    },
  });
  const capture = await captureExpressAssembly({ Router: createRequire(new URL('../../../__backend/package.json', import.meta.url))('express').Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
    const app = express();
    app.use(express.json(), (req, _res, next) => {
      req.householdId = state.household;
      const member = members.find(m => m.accountId === state.actor);
      if (member) {
        req.user = { sub: member.personId, hid: member.householdId };
        req.authIdentity = { householdId: member.householdId, actor: { kind: 'account', id: member.accountId }, membership: member,
          session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
      }
      next();
    });
    app.use('/api/v1/household', createHouseholdRouter({ userService }));
    app.use('/api/v1/admin/household', createAdminHouseholdRouter({ householdAdminService: service, hardwareNames, logger: {} }));
    app.use('/api/v1/admin/household/devices/:deviceId/console', createAdminDeviceRemoteRouter({ service: remote, logger: {} }));
    return app;
  } });
  for (const action of catalog.inventory().actions) for (const member of members) {
    grants.push({ id: action.id + member.accountId, action: action.id, effect: 'allow', scope: action.scope === 'system' ? 'system' : 'household',
      grantee: { kind: 'account', id: member.accountId } });
  }
  const observed = inventory({ mounted: capture.mounted, registrations: catalog.inventory() });
  expect(observed.issues).toEqual([]);
  const rows = observed.rows.filter(r => actions.includes(r.action));
  expect(rows).toHaveLength(32);
  expect(rows.filter(r => r.sourceOwner !== '__backend' || !r.mountedBinding || !r.observed).map(r => ({ operation: r.operation, source: r.source, sourceOwner: r.sourceOwner, mounted: !!r.mountedBinding }))).toEqual([]);
  const { declaration, errors } = expandContractManifest(loadContractManifests(['__backend'])[0]);
  expect(errors).toEqual([]);
  const subset = { ...declaration, permissions: declaration.permissions.filter(p => actions.includes(p.id)),
    operations: declaration.operations.filter(op => actions.includes(op.action)) };
  expect(subset.operations).toHaveLength(32);
  const compiled = compileContracts({ catalog, manifests: [subset], rows });
  expect(compiled.issues).toEqual([]);
  expect(compiled.permissions.every(p => p.defaultRoles.length === 0)).toBe(true);
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  const call = request(capture.result);
  const invoke = async (method, path, route = path, body, status = 200) => {
    const req = call[method](path);
    if (body !== undefined) req.send(body);
    const res = await req.expect(status);
    const document = compiled.openApi;
    const op = document.paths[route][method];
    if (body !== undefined && status < 300) {
      const schema = op.requestBody.content['application/json'].schema;
      expect(validateApiPayload(schema, body, document)).toEqual([]);
      expect(validateApiPayload(schema, false, document)).not.toEqual([]);
    }
    if (method === 'head') expect(op.responses[status].content).toBeUndefined();
    else if (res.type === 'application/json') {
      const schema = op.responses[status].content['application/json'].schema;
      expect(validateApiPayload(schema, res.body, document), method + ' ' + path).toEqual([]);
      expect(validateApiPayload(schema, false, document)).not.toEqual([]);
    }
    if (method !== 'head' && res.type === 'image/png') {
      const schema = op.responses[status].content['image/png'].schema;
      const actual = Buffer.from(res.body).toString('base64');
      expect(validateApiPayload(schema, actual, document)).toEqual([]);
      expect(validateApiPayload(schema, false, document)).not.toEqual([]);
      expect(actual).toEqual(op.responses[status].content['image/png'].examples.sample.value);
    }
    return res;
  };
  return { state, grants, invoke, call, effects, writes, compiled, config: () => ({ household: clone(household), profiles: clone(profiles), devices: clone(devices) }) };
}
