import { describe, expect, it } from 'vitest';
import { toHaNotifyData } from './PushNotificationAdapter.mjs';
import { toAndroidWire } from './AndroidAppPushAdapter.mjs';
import { NotificationIntent } from '#domains/notification/entities/NotificationIntent.mjs';

// AUD08: which transport carries a push must not change what a press calls back with.
const publicUrl = path => `https://household.example${path}`;
const APPROVAL = {
  requestId: 'apr-synthetic1', tier: 'low', nonceId: 'n1', nonce: 'c3ludGhldGljLW5vbmNl', requiresUnlock: true,
  defaultTerms: { minutes: 30 }, presets: [], custom: [], minutes: null, item: null, denyMessage: 'off', expiresAt: '2027-01-01T00:00:00Z',
};
const ACTIONS = [
  { id: 'APPROVAL_apr-synthetic1_APPROVE', label: 'Approve', requiresUnlock: true },
  { id: 'APPROVAL_apr-synthetic1_DENY', label: 'Deny', kind: 'reply' },
  { id: 'OPEN_r1', label: 'Open', kind: 'open', deepLink: '/school' },
];
// An older companion-app block beside the rich model, with an action of its own.
const LEGACY = { tag: 'old', actions: [{ action: 'OLD_PRESS', title: 'Old' }] };
const intent = extra => new NotificationIntent({ id: 'i1', title: 'T', body: 'B', metadata: { pushData: LEGACY }, ...extra });

const ha = i => (toHaNotifyData(i, { publicUrl }).data?.actions ?? []);
const callbacks = {
  ha: i => ha(i).filter(a => a.action !== 'URI').map(a => a.action),
  android: i => toAndroidWire(i).actions.filter(a => a.kind !== 'open').map(a => a.id),
};

describe('AUD08 push action identity', () => {
  it('mixed legacy and rich input gives the same callback ids on both transports', () => {
    const mixed = intent({ category: 'approval', urgency: 'high', recipient: { username: 'p', deviceId: 'phone-1' }, approval: APPROVAL, actions: ACTIONS });
    expect(callbacks.ha(mixed)).toEqual(['APPROVAL_apr-synthetic1_APPROVE', 'APPROVAL_apr-synthetic1_DENY']);
    expect(callbacks.android(mixed)).toEqual(callbacks.ha(mixed));
  });

  it('an open action goes to the same page on both and calls back on neither', () => {
    const i = intent({ category: 'school', urgency: 'normal', actions: [ACTIONS[2]] });
    expect(ha(i)).toEqual([{ action: 'URI', title: 'Open', uri: 'https://household.example/school' }]);
    expect(toAndroidWire(i).actions).toEqual([expect.objectContaining({ kind: 'open', deepLink: '/school' })]);
    expect([callbacks.ha(i), callbacks.android(i)]).toEqual([[], []]);
  });

  it('a rich action that cannot be shown does not bring the legacy ones back', () => {
    const i = intent({ category: 'school', urgency: 'normal', actions: [ACTIONS[2]] });
    expect(toHaNotifyData(i, {}).data).toEqual({ tag: 'old' });
  });

  it('a legacy block with no rich action still passes unchanged', () => {
    expect(toHaNotifyData(intent({ category: 'school', urgency: 'normal' }), { publicUrl }).data).toEqual(LEGACY);
  });
});
