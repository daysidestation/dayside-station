import { readPlan, readWorkout, startWorkout } from './workout.mjs';

/**
 * What the two ends of a visit agree on, and the small messages that keep them in step.
 *
 * The teacher's page holds the one true copy and sends all of it after every change, so a page that was reloaded or
 * missed a message is right again with the next one. The other end asks: to turn a page while it leads, or for
 * another layout. Each end draws its own picture from these few facts.
 */
export const LAYOUTS = Object.freeze(['faces', 'beside', 'full']);
export const LEADS = Object.freeze(['teacher', 'learner']);
/** What a visit can open. Each kind says what its place in the material looks like. */
const ACTIVITIES = {
  book: { start: () => ({ page: 1 }), at: value => (whole(value?.page, 1, 100_000) ? { page: value.page } : null) },
  // `plan` is the set list, `done` the counts of the finished sets of each exercise in it.
  workout: { plan: readPlan, start: startWorkout, at: readWorkout },
};

const whole = (value, from, to) => Number.isInteger(value) && value >= from && value <= to;
const text = (value, longest) => (typeof value === 'string' && value.length > 0 && value.length <= longest ? value : null);
const flag = value => value === true;

export const nothingOpen = Object.freeze({ activity: null, at: null, lead: 'teacher', layout: 'faces' });

function readActivity(raw) {
  const id = text(raw?.id, 300), title = text(raw?.title, 300), key = text(raw?.key, 100);
  if (!Object.hasOwn(ACTIVITIES, String(raw?.kind)) || !id || !title || !key) return null;
  const { plan: read } = ACTIVITIES[raw.kind], plan = read?.(raw.plan);
  if (read && !plan) return null;
  return { kind: raw.kind, id, title, key, ...(plan && { plan }) };
}

/** Opens material. `key` is new each time, so the same book opened again starts again. */
export const openActivity = (shared, { kind, id, title, plan }, key) => ({ ...shared, activity: { kind, id, title, key, ...(plan && { plan }) },
  at: ACTIVITIES[kind].start({ plan }), lead: 'teacher', layout: shared.layout === 'faces' ? 'beside' : shared.layout });
export const closeActivity = () => nothingOpen;
export const handOver = (shared, lead) => ({ ...shared, lead });
/** With nothing open there are only faces. */
export const arrange = (shared, layout) => (shared.activity && LAYOUTS.includes(layout) ? { ...shared, layout } : shared);
/** A move by whoever leads. Anyone else's, or one for material that has been closed, changes nothing. */
export function move(shared, who, key, at) {
  if (shared.lead !== who || shared.activity?.key !== key) return shared;
  const next = ACTIVITIES[shared.activity.kind].at(at, shared.activity);
  return next && JSON.stringify(next) !== JSON.stringify(shared.at) ? { ...shared, at: next } : shared;
}

/** The learner's end takes the shared copy. While it leads, its own place is newer than the one coming back. */
export function follow(mine, shared) {
  const leading = shared.lead === 'learner' && mine.lead === 'learner' && mine.activity?.key === shared.activity?.key;
  return leading ? { ...shared, at: mine.at } : shared;
}

function readShared(raw) {
  const lead = LEADS.includes(raw?.lead) ? raw.lead : 'teacher';
  if (!raw?.activity) return nothingOpen;
  const activity = readActivity(raw.activity);
  if (!activity) return null;
  return { activity, at: ACTIVITIES[activity.kind].at(raw.at, activity) ?? ACTIVITIES[activity.kind].start(activity), lead,
    layout: LAYOUTS.includes(raw.layout) ? raw.layout : 'beside' };
}

/** Anything from the other end that is not a message this page knows is null. */
export function readVisitMessage(raw) {
  switch (raw?.type) {
    // The learner's end: whether someone answered, and what it can be seen and heard with.
    case 'here': return { type: 'here', answered: flag(raw.answered), camera: flag(raw.camera), mic: flag(raw.mic),
      voice: whole(raw.voice, 0, 100) ? raw.voice : null };
    // The teacher's end.
    case 'shared': { const shared = readShared(raw.shared); return shared && { type: 'shared', shared, camera: flag(raw.camera) }; }
    case 'set': return whole(raw.voice, 0, 100) ? { type: 'set', voice: raw.voice } : null;
    // What the learner's end asks for.
    case 'ask': {
      if (LAYOUTS.includes(raw.layout)) return { type: 'ask', layout: raw.layout };
      const key = text(raw.key, 100);
      return key && raw.at ? { type: 'ask', key, at: raw.at } : null;
    }
    default: return null;
  }
}
