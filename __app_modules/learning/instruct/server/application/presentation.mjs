import { fields } from '../domain/Program.mjs';
import { wholeClip } from '../../portable/activity.mjs';

// The in-app slot belongs to the session's direction lease. A second screen
// additionally needs a physical claim shared with Showrunner.
export async function presentClip(sessions, ctx, session, command, valid, onClaim) {
  const { clips } = sessions;
  const { sessionId } = session;
  const { generation, input } = command;
  fields(input, ['index', 'target']);
  const { index, target } = input;
  const activity = session.plan.activities[session.cursor.activity];
  const cue = activity.cues?.[index];
  if (!Number.isSafeInteger(index) || cue?.operation !== 'clip' || typeof target !== 'string') return null;
  const { args } = cue;
  const failed = code => ({ index, status: 'failed', code });
  const overlay = target === 'overlay';
  const allowed = async () => valid() && (overlay || (await clips.targets(ctx.identity, target)).some(item => item.id === target))
    && await clips.verify(ctx.identity, args, target) && valid();
  if (!overlay && !wholeClip(args)) return failed('UNSUPPORTED');
  if (overlay) return await allowed() ? { index, target, status: 'sent', args } : failed('UNAVAILABLE');
  const handle = await sessions.claimTarget(ctx, { sessionId, generation, slot: activity.slotId,
    target: { device: target, kind: 'screen' } }, allowed);
  if (!handle.generation) return failed(handle.status === 'busy' ? 'BUSY' : 'UNAVAILABLE');
  try {
    await onClaim(handle, { index, target, status: 'pending' });
    const result = await sessions.present(handle, { kind: 'play', content: args.resource.id });
    if (result.ok || result.late) return { index, target, status: result.confirmed ? 'on' : 'sent' };
    return failed(result.code === 'IN_CALL' ? 'IN_CALL' : 'UNAVAILABLE');
  } catch {
    return failed('UNAVAILABLE');
  } finally {
    // The caller retains successful claims until explicit dismissal.
    if (!valid()) sessions.presentation.release(handle, { leave: false });
  }
}

// A native screen or piano can already occupy the direction lease.
// Only the handle acquired for this clip belongs to its dismissal.
export function releaseClip(sessions, owner, leave = false) {
  const handle = owner.clipTarget;
  if (!handle) return;
  sessions.presentation.release(handle, { leave });
  if (owner.target === handle) owner.target = null;
  owner.clipTarget = null;
}

export async function currentPresentation(sessions, ctx, session, owner, live) {
  try {
    const { target, index } = live;
    const { args } = session.plan.activities[session.cursor.activity].cues[index];
    if (target !== 'overlay' && (!sessions.presentation.owns(owner.clipTarget)
      || !(await sessions.clips.targets(ctx.identity, target)).some(item => item.id === target))) return false;
    return await sessions.clips.verify(ctx.identity, args, target);
  } catch {
    return false;
  }
}

export async function cueView(sessions, ctx, activity, owner, mine) {
  if (!activity.cues?.length) return {};
  const view = {};
  const { clips } = sessions;
  const live = owner?.presentation;
  if (mine) {
    view.cues = activity.cues.map(({ operation, args, privateNotes, display }) => ({ operation, args, privateNotes, display }));
    if (activity.cues.some(cue => cue.operation === 'clip')) {
      view.targets = await clips.targets(ctx.identity).catch(() => []);
    }
  }
  if (live?.args && await clips.verify(ctx.identity, live.args, 'overlay').catch(() => false)) {
    view.presentation = live;
  } else if (mine && live) {
    view.presentation = live.args ? { status: 'failed', index: live.index, code: 'UNAVAILABLE' } : live;
  }
  return view;
}
