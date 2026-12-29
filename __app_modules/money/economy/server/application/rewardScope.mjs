// The registered dispatcher supplies either the verified account projection or
// the exact operation(s) rechecked against the current station credential.
export function resolveRewardScope(req, { action = 'earnings.roster.rewards.read', operation = '/earnings/rewards', displayLearners = [] } = {}) {
  const rewards = operation === '/earnings/rewards' || operation === '/economy/events';
  const household = req.householdId;
  const deny = (status = 403) => { throw Object.assign(new Error('Reward access denied'), { status }); };
  if (!['GET', 'HEAD'].includes(req.method)) deny();
  const access = req.accessData;
  const station = req.screenAccess;
  if (!station && !access) deny(401);
  if (!household || (station && access)) deny();
  let actor = null, screen = null, revision, contexts, fields, actions;
  let subjects = req.rewardSubjects?.() ?? [];
  if (station) {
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

// Keep the shared cache intact. Construct a new display result by inclusion.
export function scopedRewards(board, scope) {
  const learners = board.learners.filter(l => scope.subjects.includes(l.learnerId)).map(({ learnerId, name }) => ({ learnerId, name }));
  const privateRoster = scope.fields.includes('gold') && scope.fields.includes('rewards');
  const personal = Object.fromEntries(learners.map(({ learnerId }) => {
    const profile = board.rewards.personal[learnerId];
    return [learnerId, privateRoster ? profile : { silver: profile?.silver ?? null }];
  }));
  // Contest results name other participants. Omit them on a narrowed roster.
  const visible = new Set(learners.map(l => l.learnerId));
  const gems = privateRoster && learners.length === board.learners.length ? board.rewards.gems.filter(gem =>
    gem.holders.every(id => visible.has(id)) && (gem.standings ?? []).every(row => visible.has(row.learnerId))) : [];
  return { mode: board.mode, week: board.week, learners, rewards: { legacy: board.rewards.legacy, gems, personal } };
}
