// The registered dispatcher supplies either the verified account projection or
// the exact operation(s) rechecked against the current station credential.
export async function readRewardScope(req, options) {
  const reader = req.accessEnforced === false && !req.screenAccess && !req.accessData
    ? await req.rewardReader?.(options.operation, options.displayLearners, options.context) : null;
  return resolveRewardScope(req, options, reader);
}

export function resolveRewardScope(req, { action = 'earnings.roster.rewards.read', operation = '/earnings/rewards', context, displayLearners = [] } = {}, reader = null) {
  const rewards = operation === '/earnings/rewards' || operation === '/economy/events';
  const household = req.householdId;
  const deny = (status = 403) => { throw Object.assign(new Error('Reward access denied'), { status }); };
  if (!['GET', 'HEAD'].includes(req.method)) deny();
  const access = req.accessData;
  const station = req.screenAccess;
  const open = req.accessEnforced === false && reader && !station && !access;
  if (!open && !station && !access) deny(401);
  if (!household || (station && access)) deny();
  let actor = null, screen = null, revision, contexts, fields, actions;
  let subjects = req.rewardSubjects?.() ?? [];
  if (open && reader.screen) {
    if (!rewards) deny();
    subjects = displayLearners;
    screen = reader.screen;
    contexts = reader.areas;
    actions = ['room.view'];
    fields = ['identity', 'silver', 'standings', 'progress'];
  } else if (open && (reader.home || reader.actor)) {
    if (reader.actor) actor = { kind: 'account', id: reader.actor };
    subjects = reader.self ? displayLearners.filter(id => id === reader.self) : displayLearners;
    if (reader.self && !subjects.length) deny();
    // The board's list says who is shown there. It keeps nobody at home from one person's bank.
    if (!reader.self && req.params?.userId) subjects = [...new Set([...subjects, req.params.userId])];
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
  if (context && !contexts.includes(context)) deny();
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
