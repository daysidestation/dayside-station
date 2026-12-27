import { useEffect, useRef, useState } from 'react';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { useAccessShell, useReopened } from './accessShell.js';
import { askPolicy, newAssignmentId } from './usePolicyEditing.js';
import { GROUP } from './words.js';

/** The permissions a preview moves, each with who and which way: two previews that agree on these do the same to people. */
export const movesOf = (changes = []) => changes.filter(row => row.before?.effect !== row.after?.effect)
  .map(row => [row.subject?.id, row.action, row.before?.effect, row.after?.effect].join(' ')).sort();
const agree = (a, b) => { const [x, y] = [movesOf(a), movesOf(b)]; return x.length === y.length && x.every((row, index) => row === y[index]); };

/**
 * A new group, with its people and perhaps a role, as one review and one
 * Publish. The server saves it as two changes: the group, which gives nothing,
 * and then the role on the revision that made.
 *
 * It cannot preview a role for a group that does not exist, so the review asks
 * what the role would give each person chosen. After the group is saved the
 * role is previewed again, for the group itself, and is published only when
 * that says the same as what was reviewed.
 *
 * What comes back has the shape of `usePolicyEditing`, so the same dock shows
 * it, with `outcome` beside it once something was saved or may have been:
 *
 *   half      the group is saved and the role is not given; `why` says why
 *   unsure    the server did not answer the save and could not be read since, so neither is known
 */
export function useNewGroup(editing) {
  const { policy } = editing;
  const { saved: tell, write, refused } = useAccessShell();
  const [state, setState] = useState({ at: 'idle' });
  useReopened(() => setState(now => (now.at === 'failed' && now.failure.locked ? { at: 'idle' } : now)));
  const turn = useRef(0);
  const sending = useRef(false);
  useEffect(() => () => { turn.current += 1; }, []);
  const ask = (candidate, revision, householdId) => askPolicy(write, 'preview', { revision, candidate: { ...candidate, householdId } });
  const give = (roleId, subject) => ({ kind: 'assign', assignment: { id: newAssignmentId(), roleId, subject, resource: null } });

  function failed(failure) {
    setState({ at: 'failed', failure });
    if (failure.kind === 'stale' || failure.kind === 'off') editing.reload();
  }

  async function review({ id, personIds, roleId = null }) {
    if (!policy || sending.current) return;
    const mine = ++turn.current;
    const { revision, householdId } = policy;
    setState({ at: 'asking' });
    const group = await ask({ kind: 'saveGroup', group: { id, personIds } }, revision, householdId);
    if (mine !== turn.current) return;
    if (group.failure) { failed(group.failure); return; }
    const changes = [];
    for (const personId of roleId ? personIds : []) {
      const given = await ask(give(roleId, { kind: 'person', id: personId }), revision, householdId);
      if (mine !== turn.current) return;
      if (given.failure) { failed(given.failure); return; }
      changes.push(...given.result.changes ?? []);
    }
    setState({ at: 'review', id, roleId, digest: group.result.digest, preview: {
      revision, householdId, candidate: { kind: 'saveGroup', group: { id, personIds } }, changes,
      diff: { ...group.result.diff, assignmentChanges: roleId ? [{ before: null, after: { roleId, subject: { kind: 'group', id }, resource: null } }] : [] },
    } });
  }

  /** The policy as the server has it now, or null when it cannot be read. A save that was not answered is settled by this and never sent again. */
  async function readNow() {
    try {
      const response = await daysideApiResponse(ACCESS_API);
      if (response.ok) return await response.json();
      void refused(response.status, 'again');
    } catch { /* Not known: said as that. */ }
    return null;
  }
  const isSaved = (now, id) => (now.groups ?? []).some(group => group.id === id);
  const isGiven = (now, id, roleId) => (now.assignments ?? []).some(row => row.roleId === roleId && row.subject?.kind === 'group' && row.subject.id === id);

  /** The second change: previewed for the group itself, and published only when it says what was reviewed. */
  async function giveRole({ id, roleId, preview }, revision) {
    const half = why => setState({ at: 'half', id, roleId, why });
    const again = await ask(give(roleId, { kind: 'group', id }), revision, preview.householdId);
    if (again.failure) { half(again.failure.kind); return; }
    if (!agree(again.result.changes, preview.changes)) { half('differs'); return; }
    const given = await askPolicy(write, 'activate', { revision, digest: again.result.digest });
    if (given.result) { finished({ id, preview, roleId }, given.result.revision); return; }
    if (given.failure.kind !== 'unreachable') { half(given.failure.kind); return; }
    const now = await readNow();
    if (now && isGiven(now, id, roleId)) finished({ id, preview, roleId }, now.revision); else half(now ? 'unreachable' : 'unsure');
  }
  const finished = ({ id, preview, roleId }, revision) => setState({ at: 'done', id, roleId, published: { from: preview.revision, revision, candidate: preview.candidate } });

  /** After a save with no answer: what the server has decides whether it was made. */
  async function settle(made) {
    const now = await readNow();
    if (!now) { setState({ ...made, at: 'unsure' }); return; }
    if (!isSaved(now, made.id)) { setState({ at: 'failed', failure: { kind: 'unreachable', text: GROUP.notMade } }); return; }
    if (!made.roleId) finished(made, now.revision);
    // Only the revision this save made is one the role was reviewed for.
    else if (now.revision === made.preview.revision + 1) await giveRole(made, now.revision);
    else setState({ at: 'half', id: made.id, roleId: made.roleId, why: 'stale' });
  }
  async function once(work) {
    if (sending.current) return;
    sending.current = true;
    try { await work(); } finally { sending.current = false; tell(); }
  }

  const publish = () => state.at === 'review' && once(async () => {
    const { id, roleId, digest, preview } = state;
    setState({ ...state, at: 'publishing' });
    const saved = await askPolicy(write, 'activate', { revision: preview.revision, digest });
    if (saved.failure?.kind === 'unreachable') await settle(state);
    else if (saved.failure) failed(saved.failure);
    else if (roleId) await giveRole(state, saved.result.revision);
    else finished({ id, preview, roleId }, saved.result.revision);
  });
  const check = () => state.at === 'unsure' && once(() => settle(state));

  const reset = () => { turn.current += 1; setState({ at: 'idle' }); };
  const showing = ['review', 'publishing'].includes(state.at);
  return {
    ...editing,
    at: state.at, id: state.id ?? null, roleId: state.roleId ?? null,
    outcome: ['half', 'unsure'].includes(state.at) ? { kind: state.at, why: state.why ?? null } : null,
    preview: showing ? state.preview : null, busy: state.at === 'asking' || state.at === 'publishing',
    failure: state.failure ?? null, published: state.published ?? null,
    held: editing.held || showing || state.at === 'asking',
    create: review, publish, check, cancel: reset, dismiss: reset,
  };
}
