// The registered dispatcher supplies either the verified account projection or
// the exact operation(s) rechecked against the current station credential.
export function resolveRewardScope(req, { action = 'earnings.roster.rewards.read', operation = '/earnings/rewards', displayLearners = [] } = {}) {
  const rewards = operation === '/earnings/rewards' || operation === '/economy/events';
  const household = req.householdId;
  const deny = (status = 403) => { throw Object.assign(new Error('Reward access denied'), { status }); };
  if (!['GET', 'HEAD'].includes(req.method)) deny();
  const access = req.accessData;
  const station = req.screenAccess;
  // Off and Warn: today's checks have already let this request in, and Warn only
  // logs what the rules would refuse. The composition says so explicitly; without
  // its word the request is held to the rules.
  const open = req.accessEnforced === false && !station && !access;
  if (!open && !station && !access) deny(401);
  if (!household || (station && access)) deny();
  let actor = null, screen = null, revision, contexts, fields, actions;
  let subjects = req.rewardSubjects?.() ?? [];
  if (open) {
    subjects = displayLearners;
    contexts = rewards ? ['earnings', 'fitness', 'school', 'piano', 'arcade'] : ['earnings'];
    actions = [rewards ? 'earnings.history' : action];
    fields = ['identity', 'silver', 'rewards', 'standings'];
    // Gold is only for the bank.
    if (action === 'economy.history') fields.push('gold', 'history');
  } else if (station) {
    const rows = station.operations.filter(row => row.operation === req.method + ' /api/v1' + operation && row.kind === 'view');
    if (!rows.length || !req.screen?.shared || req.screen.householdId !== household || req.authIdentity) deny();
    subjects = subjects.filter(id => displayLearners.includes(id));
    screen = req.screen.id;
    revision = station.revision;
    const area = row => rewards && row.area === 'emulator' ? 'arcade' : row.area;
    contexts = rows.map(area);
    fields = ['identity', 'silver'];
    actions = ['room.view'];
    if (rewards && rows.every(row => row.rewardStandings === true)) fields.push('standings');
  } else {
    const identity = req.authIdentity;
    if (rewards && access.projectionId === 'earnings.history.response') {
      if (!req.query?.learnerId || access.resource.type !== 'person'
          || req.query.learnerId !== identity?.membership?.storageKey) deny();
      action = 'earnings.history';
    }
    if (!identity?.session || identity.householdId !== household || access.householdId !== household
        || access.actor.kind !== 'account' || access.actor.id !== identity.actor.id
        || access.projectionId !== action + '.response') deny();
    actor = access.actor;
    revision = access.policyRevision;
    contexts = rewards ? ['earnings', 'fitness', 'school', 'piano', 'arcade'] : ['earnings'];
    actions = [action];
    if (access.resource.type === 'person') {
      if (access.subjectPersonId !== identity.membership?.personId) deny();
      subjects = subjects.filter(id => id === identity.membership.storageKey);
      if (!subjects.length) deny();
    }
    fields = ['identity', 'silver', 'rewards'];
    if (action === 'earnings.roster.rewards.read' || action === 'economy.history') fields.push('gold');
    if (action === 'economy.history') fields.push('history');
  }
  const peers = subjects;
  for (const input of [req.params, req.query, req.body]) {
    if (!input) continue;
    for (const key of ['householdId', 'hid', 'homeId', 'household']) if (input[key] != null && input[key] !== household) deny();
    for (const key of ['context', 'area']) {
      if (input[key] == null) continue;
      contexts = contexts.filter(id => id === input[key]);
      if (!contexts.length) deny();
    }
    for (const key of ['userId', 'learnerId', 'subject', 'user', 'username', 'learner']) {
      if (input[key] == null) continue;
      subjects = subjects.filter(id => id === input[key]);
      if (!subjects.length) deny();
    }
  }
  return { household, actor, screen, subjects, peers, contexts, fields, actions, revision };
}
