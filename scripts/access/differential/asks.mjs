import { people } from './callers.mjs';
import { houseFiles } from './houseFiles.mjs';

/**
 * The fourth set: a request for a parent's approval, and a home automation trigger, in an
 * installation of its own. The approver has no device, so nobody is asked. The trigger is a
 * dry run, so nothing is dispatched. An answer here says only that the caller was let in.
 */
const ASKER = 'ready-asker';
const TYPE = 'ready.sample';
const CLAIM = 'approvals.ready-sample.granted';
const GATE = 'ready.sample-allowed';
const PLACE = 'ready-place';

// Each caller asks for a person of its own. Both runs share the files, so a type allows two open requests.
const ask = (as, subjectId) => ({ id: `approvals.${as}.target`, as, method: 'POST', path: '/approvals/requests',
  body: { type: TYPE, subjectId, deviceId: ASKER } });

export const requests = [
  ask('member', people.member.id),
  ask('anonymous', people.child.id),
  { id: 'trigger.service-home-assistant.target', as: 'service-home-assistant', method: 'GET', path: `/trigger/${PLACE}/state/on?dryRun=1` },
];

export function prepare({ data }) {
  const { read, write, writeNew, addDevices } = houseFiles(data);
  addDevices([ASKER]);

  writeNew('state-gates/approvals', { schema: 'dayside.approvals/v1', request_types: { [TYPE]: {
    label: 'try a sample', entitlement: TYPE, claim_type: CLAIM, subjects: [people.member.id, people.child.id], requesters: [ASKER],
    // The one adult who owns no device: the owner has the phone.
    approvers: [people.admin.id], quorum: 1, tier: 'low', expires_after: 'PT20M', limits: { open_per_subject: 2 },
    conditions: { default_terms: { minutes: 15 } },
  } } });
  // The installation has a policy, and features that need it: add to it, one revision on.
  const policy = read('state-gates/config');
  write('state-gates/config', { ...policy, policy_revision: policy.policy_revision + 1,
    publishers: { ...policy.publishers, approvals: { description: 'Sample approvals' } },
    claim_types: { ...policy.claim_types, [CLAIM]: { schema_version: 1, value: { type: 'boolean' }, subject_kinds: ['learner'], period_kinds: ['interval'],
      accepted_publishers: ['approvals'], visibility: 'subscriber' } },
    gates: { ...policy.gates, [GATE]: { schema_version: 1, subject_kinds: ['learner'], period_kinds: ['interval'], expression: { claim: {
      type: CLAIM, publisher: 'approvals', period: { kind: 'interval', id: 'approvals-current', startsAt: 0, endsAt: null } } } } },
    entitlements: { ...policy.entitlements, [TYPE]: { gate: GATE, failure_posture: 'fail_closed' } } });

  writeNew('triggers/sources', { [PLACE]: { modality: 'state', target: ASKER, states: { on: { action: 'clear' } } } });
}
