/** A config document and helpers shared by the approvals tests. Placeholder users and devices only. */
import { parseApprovalConfig } from '../RequestType.mjs';

export const HOUSEHOLD = Object.freeze({
  users: ['user_1', 'user_2', 'user_3', 'user_4'],
  devices: ['piano', 'phone', 'phone2'],
});

export function configDocument(overrides = {}) {
  return {
    schema: 'dayside.approvals/v1',
    approver_groups: { parents: ['user_1', 'user_2'] },
    request_types: {
      'piano.extra-game-time': {
        label: 'play piano games',
        entitlement: 'piano.games',
        claim_type: 'approvals.piano-games.granted',
        subjects: ['user_3', 'user_4'],
        requesters: ['piano'],
        approvers: 'parents',
        escalate_after: 'PT5M',
        quorum: 1,
        tier: 'low',
        requires_unlock: true,
        expires_after: 'PT20M',
        on_expiry: 'deny',
        attention: { level: 'full-screen', vibration: 'double' },
        limits: { open_per_subject: 1, per_day: 3 },
        deny_message: 'optional',
        conditions: {
          default_terms: { minutes: 15 },
          presets: [
            { id: '15m', label: '15 min', terms: { minutes: 15 } },
            { id: 'today', label: 'Today', terms: { until: 'end_of_day' } },
          ],
          custom: ['minutes', 'until'],
          minutes: { min: 5, max: 60 },
        },
        ...overrides,
      },
    },
  };
}

/** The parsed type, with overrides on the YAML. */
export function pianoType(overrides = {}) {
  const parsed = parseApprovalConfig(configDocument(overrides), HOUSEHOLD);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.config.types.get('piano.extra-game-time');
}

export const TZ = 'America/Los_Angeles';
/** 2026-12-07 10:00 in Los Angeles. */
export const T0 = Date.parse('2026-12-07T10:00:00-08:00');

export const actor = (userId, { biometric = false, deviceId = 'phone', keyId = 'device-1' } = {}) => ({ userId, deviceId, keyId, biometric });
