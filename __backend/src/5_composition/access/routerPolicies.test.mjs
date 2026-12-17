import { describe, expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { policyForHttp } from './routerPolicies.mjs';

describe('HTTP router policies', () => {
  it.each([
    ['GET', '/api/v1/admin/config/files{/*splat}', { id: 'installation.config.read', scope: 'system', authority: null, kind: 'data' }],
    ['POST', '/api/v1/admin/access/workloads/issue', { id: 'installation.workloads.write', scope: 'system', authority: null, delegated: true }],
    ['GET', '/api/v1/admin/health-coach/members/:username/config/:document', { scope: 'person', authority: null, delegated: true }],
    ['HEAD', '/api/v1/agents/:agentId/memory/:userId', { scope: 'person', delegated: true }],
    ['POST', '/api/v1/health/nutrition/cleanup/run', { id: 'nutrition.write', scope: 'person', delegated: true }],
    ['HEAD', '/api/v1/health/day', { id: 'nutrition.history', scope: 'person', delegated: true }],
    ['GET', '/api/v1/health/daily', { id: 'health.history', scope: 'person', delegated: true }],
    ['GET', '/api/v1/piano/users/:userId/studio', { scope: 'person', delegated: true }],
    ['GET', '/api/v1/home/calendar', { scope: 'person', delegated: true }],
    ['HEAD', '/api/v1/home-automation/ha/script/:scriptId', { id: 'home.control', kind: 'command' }],
    ['GET', '/api/v1/printer/feed-button/on{/:location}', { id: 'printer.write', kind: 'command' }],
    ['GET', '/api/v1/camera/:id/snap', { id: 'camera.read', scope: 'household', proof: ['session'] }],
    ['POST', '/api/v1/camera/:id/event', { proof: ['service'], delegated: true }],
    ['POST', '/api/v1/device/station/session', { proof: ['open'], delegated: true }],
    ['POST', '/api/v1/auth/token', { proof: ['open'], delegated: true }],
    ['DELETE', '/api/v1/auth/sessions/:id', { proof: ['session'], scope: 'person', delegated: true }],
    ['GET', '/finance/data', { id: 'finance.full.read', delegated: true }],
    ['GET', '/cost/spend/user', { id: 'finance.full.read', delegated: true }],
    ['GET', '/api/v1/school/transcript', { scope: 'person', delegated: true }],
    ['POST', '/api/v1/school/card-ladder/admin/regrade', { id: 'school.teacher.write', authority: 'admin', delegated: true }],
    ['GET', '/api/v1/school/language/teacher/:learnerId/history', { authority: 'admin', delegated: true }],
    ['GET', '/api/v1/fitness/sessions/:sessionId', { scope: 'person', delegated: true }],
    ['HEAD', '/api/v1/fitness/receipt/:sessionId/print{/:location}', { kind: 'command', scope: 'person', delegated: true }],
    ['POST', '/api/v1/fitness/provider/webhook', { proof: ['service'], delegated: true }],
    ['DELETE', '/api/v1/fitness/fingerprints', { authority: 'admin', delegated: true }],
    ['HEAD', '/api/v1/device/:deviceId/commands', { id: 'device.inbox.write', kind: 'command', proof: ['device'], delegated: true }],
    ['GET', '/api/v1/device/:deviceId/volume', { kind: 'data' }],
    ['GET', '/api/v1/device/:deviceId/volume/:level', { kind: 'command', delegated: true }],
    ['POST', '/api/v1/device/:deviceId/nfc/admin', { authority: 'admin', delegated: true }],
    ['GET', '/api/v1/feed/data/export', { id: 'feed.export', scope: 'person', delegated: true }],
    ['GET', '/api/v1/gratitude/card/print{/:location}', { kind: 'command', scope: 'person', delegated: true }],
    ['HEAD', '/api/v1/harvest/:serviceId', { id: 'installation.harvest.write', kind: 'command', scope: 'system' }],
    ['GET', '/build.txt', { proof: ['open'], scope: 'system', delegated: true }],
  ])('classifies %s %s', (method, path, expected) => {
    const policy = policyForHttp(method, path);
    expect(policy).toMatchObject(expected);
    expect(new ActionCatalog([policy]).action(policy.id)).toBeTruthy();
  });

  it.each([
    ['GET', '/api/v1/new-app'],
    ['GET', '/api/v1/admin/new-private-feature'],
    ['GET', '/api/v1/home/unreviewed-operation'],
    ['GET', '/api/v1/camera/:id/snap?raw=true'],
    ['GET', '/camera/:id/snap'],
    ['GET', '/api/v1/finance/data'],
    ['GET', '/finance/retirement'],
    ['*', '/api/v1/test/{*splat}'],
    ['TRACE', '/api/v1/health'],
  ])('leaves %s %s unclassified', (method, path) => {
    expect(policyForHttp(method, path)).toBeNull();
  });
});
