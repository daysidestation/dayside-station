import { isRestartFailure } from '../../../../../frontend/src/lib/backendAvailability.mjs';
import { personalRewards } from '../../../../../frontend/src/lib/economy/rewardModel.js';
import { schoolApi } from '../schoolApi.js';
import { schoolLog } from '../schoolLog.js';
import { ringProgressByLearner } from '../status/agendaStatusModel.js';

const good = result => result?.ok && result.data;
const number = value => Number.isFinite(value) ? value : null;
function bounded(read, resource) {
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      schoolLog.selfServiceError('rewards.preload-failed', { resource, reason: 'timeout' });
      resolve({ ok: false });
    }, 15_000);
    Promise.resolve().then(read).then(result => { clearTimeout(timer); resolve(result); }, error => {
      clearTimeout(timer);
      if (!isRestartFailure(error)) schoolLog.selfServiceError('rewards.preload-failed', { resource, error: error?.message });
      resolve({ ok: false });
    });
  });
}

export function createRewardsCache(api = schoolApi, { readGates = () => api.stateGates({ gateId: 'fitness.weekly-rings', periodKind: 'interval' }) } = {}) {
  let snapshots = {};
  let currentIds = [];
  let active = null;
  let activeKey = '';
  let rerun = false;
  const listeners = new Set();
  const publish = next => { snapshots = next; for (const listener of listeners) listener(); };

  const refresh = (ids = currentIds, { again = false } = {}) => {
    currentIds = [...new Set(ids)].sort();
    const wanted = new Set(currentIds);
    if (Object.keys(snapshots).some(id => !wanted.has(id))) publish(Object.fromEntries(Object.entries(snapshots).filter(([id]) => wanted.has(id))));
    const key = currentIds.join('|');
    if (active) { rerun ||= again || key !== activeKey; return active; }
    if (!currentIds.length) return Promise.resolve();
    const readingIds = [...currentIds]; activeKey = key;
    active = Promise.all([
      bounded(() => api.rewards(), 'rewards'),
      bounded(readGates, 'rings'),
    ]).then(([result, gates]) => {
      const board = good(result);
      const gatesReady = good(gates) && Array.isArray(gates.data.items);
      const rings = gatesReady ? ringProgressByLearner(gates.data) : {};
      const next = { ...snapshots };
      for (const id of readingIds) {
        if (!currentIds.includes(id)) continue;
        const old = snapshots[id];
        const off = board?.mode === 'off';
        const profile = Array.isArray(board?.rewards?.gems) && personalRewards(board.rewards, id);
        const ready = off || Boolean(profile);
        const now = Date.now();
        const week = ready ? board.week ?? null : old?.week ?? null;
        const stale = !ready || !gatesReady;
        next[id] = {
          learnerId: id, week, mode: ready ? board.mode : old?.mode ?? 'unknown',
          rewards: ready ? profile || null : old?.rewards ?? null,
          silver: ready ? number(profile?.silver) : old?.silver ?? null,
          gold: ready ? number(profile?.gold) : old?.gold ?? null,
          rings: gatesReady && ready ? number(rings[id]?.current) : week && old?.week === week ? old.rings : null,
          stale, error: stale ? { kind: 'partial-read' } : null,
          updatedAt: stale ? old?.updatedAt ?? null : now,
          lastSuccessAt: stale ? old?.lastSuccessAt ?? null : now,
        };
      }
      publish(next);
    }).finally(() => {
      active = null;
      if (rerun) { rerun = false; refresh(currentIds); }
    });
    return active;
  };

  return {
    getSnapshot: () => snapshots,
    getLearner: id => snapshots[id],
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    refresh,
  };
}

export const rewardsCache = createRewardsCache();
