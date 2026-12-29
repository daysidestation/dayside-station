// Compare the weekly results by source, never by a wallet total. A missing or
// unreadable source keeps its previous high water mark until the week changes.
export function rewardChanges(previous, board) {
  const same = previous?.v === 3 && previous.week === board.week;
  const counts = same ? { ...previous.counts } : {};
  const awards = [];
  const names = Object.fromEntries(board.learners.map(l => [l.learnerId, l.name]));
  function record(type, id, ruleId, value, label, extra = {}) {
    if (!Number.isFinite(value)) return;
    const key = JSON.stringify([type, id, ruleId]);
    const before = counts[key];
    counts[key] = Math.max(value, before ?? 0);
    if (!same || before == null || value <= before) return;
    awards.push({
      type, learnerId: id, ruleId, categoryId: ruleId,
      label, name: names[id], count: Number((value - before).toFixed(6)), kind: 'earned', ...extra,
    });
  }
  for (const g of board.rewards.gems) {
    if (g.state === 'unknown') continue;
    const won = g.state === 'won';
    record('gems', null, g.id, won ? 1 : 0, g.label, {
      kind: 'won', area: g.area, categoryId: g.categoryId, activity: g.activity, color: g.color, learnerId: g.holders[0], holders: g.holders,
      name: g.holders.map(id => names[id]).join(' & '),
    });
  }
  for (const [id, p] of Object.entries(board.rewards.personal)) {
    for (const goal of p.goals) {
      if (goal.state !== 'indeterminate') record('pearls', id, goal.id, board.rewards.legacy ? Number(goal.state === 'earned') : goal.amount,
        goal.label, { area: goal.area, categoryId: goal.categoryId, activity: goal.activity, goalOnly: board.rewards.legacy });
    }
    for (const [metal, n] of Object.entries(p.medallions ?? {})) {
      record('medallions', id, 'medallions-' + metal, n, metal[0].toUpperCase() + metal.slice(1), { metal });
    }
    if (!p.trophyUnavailable) {
      const byRule = new Map();
      for (const trophy of p.trophies) {
        const list = byRule.get(trophy.ruleId) ?? [];
        list.push(trophy);
        byRule.set(trophy.ruleId, list);
      }
      for (const [ruleId, list] of byRule) {
        const key = JSON.stringify(['trophies', id, ruleId]);
        if (same && previous.complete?.includes(id)) counts[key] ??= 0;
        record('trophies', id, ruleId, list.length, list.at(-1).label, { area: list[0].area, categoryId: list[0].categoryId, activity: list[0].activity });
      }
    }
  }
  const complete = Object.keys(board.rewards.personal).filter(id => !board.rewards.personal[id].trophyUnavailable || (same && previous.complete?.includes(id)));
  return { awards, snapshot: { v: 3, week: board.week, counts, complete } };
}

// Only the authorized workout /paid response has posted Silver. A balance,
// projection or pending ring count cannot confirm a transaction.
export function workoutReceipts(body, participants, since) {
  if (!body?.sessionId || body.mode !== 'live' || body.simulation || !participants?.length) return [];
  return body.learners.flatMap(({ learnerId, entries }) => {
    if (!participants.includes(learnerId)) return [];
    return entries.filter(e => e.txnId && e.silver > 0 && Date.parse(e.at) >= since)
      .map(({ txnId, at, silver }) => ({
        id: txnId, transactionRef: txnId, occurredAt: at, amount: silver, subjects: [learnerId],
        type: 'silver.earned', contexts: ['fitness'], ruleId: 'rings',
      }));
  });
}
