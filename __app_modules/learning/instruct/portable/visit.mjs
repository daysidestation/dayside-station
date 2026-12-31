/**
 * Both visit pages read the station's stage through the activities on offer. The station controls
 * leadership, layout and the current opening. The activities check their own data and positions.
 *
 * What there is to do together comes from outside: `activities` is a Map from a kind to its activity, the same at both
 * ends. Each belongs to the app whose material it uses, and Instruct knows none by name. An activity has:
 * - `label`, `about`, `icon`: how it is offered;
 * - `words`: `name`, `start`, `give`, `take`, `leading`, `close`, for the buttons around it;
 * - `Picker({ picked, onPick })`: finds or makes an item `{ id, title, from?, image?, plan? }`;
 * - `Stage({ activity, at, leading, onMove })`: one end's view of it. `turnsWithArrows` when it uses the arrow keys;
 * - `start(activity)`: where it begins, `readPlace(raw, activity)`: a place from the other end, or null;
 * - `readPlan(raw)`, when an item carries a plan of its own, and `summary(at, activity)`, when something is left to note.
 */
export const LAYOUTS = Object.freeze(['faces', 'beside', 'full']);
export const LEADS = Object.freeze(['teacher', 'learner']);
const whole = (value, from, to) => Number.isInteger(value) && value >= from && value <= to;
const text = (value, longest) => (typeof value === 'string' && value.length > 0 && value.length <= longest ? value : null);
const flag = value => value === true;

export const nothingOpen = Object.freeze({ activity: null, at: null, lead: 'teacher', layout: 'faces' });

export const closeActivity = () => nothingOpen;
export const handOver = (shared, lead) => ({ ...shared, lead });
/** With nothing open there are only faces. */
export const arrange = (shared, layout) => (shared.activity && LAYOUTS.includes(layout) ? { ...shared, layout } : shared);
/** The learner's end takes the shared copy. While it leads, its own place is newer than the one coming back. */
export function follow(mine, shared) {
  const leading = shared.lead === 'learner' && mine.lead === 'learner' && mine.activity?.key === shared.activity?.key;
  return leading ? { ...shared, at: mine.at } : shared;
}

/** What depends on the activities on offer. */
export function visitRules(activities) {
  const readActivity = raw => {
    const id = text(raw?.id, 300), title = text(raw?.title, 300), key = text(raw?.key, 100), offered = activities.get(raw?.kind);
    if (!offered || !id || !title || !key) return null;
    const plan = offered.readPlan?.(raw.plan);
    return offered.readPlan && !plan ? null : { kind: raw.kind, id, title, key, ...(plan && { plan }) };
  };
  const readShared = raw => {
    if (!raw?.activity) return nothingOpen;
    const activity = readActivity(raw.activity);
    if (!activity) return null;
    const { readPlace, start } = activities.get(activity.kind);
    return { activity, at: readPlace(raw.at, activity) ?? start(activity), lead: LEADS.includes(raw.lead) ? raw.lead : 'teacher',
      layout: LAYOUTS.includes(raw.layout) ? raw.layout : 'beside' };
  };
  return {
    /** The station knows the opening and provider. Both pages check the content before using it. */
    stageItem(item, opening) {
      const activity = readActivity({ ...item, key: opening });
      if (!activity) return null;
      const { kind: provider, id, title, plan: data } = activity;
      return { provider, id, title, opening, ...(data && { data }) };
    },
    readStage({ item, place, lead, size }) {
      if (!item) return nothingOpen;
      const { provider: kind, id, title, opening: key, data: plan } = item;
      return readShared({ activity: { kind, id, title, key, plan }, at: place,
        lead: lead === 'called' ? 'learner' : 'teacher', layout: size === 'away' ? 'faces' : size }) ?? nothingOpen;
    },
    /** An item from a lineup that was saved, or null when nothing on offer can open it. */
    readItem: raw => readActivity({ ...raw, key: 'item' }) && raw,
    /** Opens material. `key` is new each time, so the same item opened again starts again. */
    openActivity(shared, item, key) {
      const activity = readActivity({ ...item, key });
      return activity ? { activity, at: activities.get(activity.kind).start(activity), lead: 'teacher', layout: shared.layout === 'faces' ? 'beside' : shared.layout } : shared;
    },
    /** A move by whoever leads. Anyone else's, or one for material that has been closed, changes nothing. */
    move(shared, who, key, at) {
      if (shared.lead !== who || shared.activity?.key !== key) return shared;
      const next = activities.get(shared.activity.kind).readPlace(at, shared.activity);
      return next && JSON.stringify(next) !== JSON.stringify(shared.at) ? { ...shared, at: next } : shared;
    },
    /** Anything from the other end that is not a message this page knows is null. */
    readVisitMessage(raw) {
      switch (raw?.type) {
        // The learner's end: whether someone answered, and what it can be seen and heard with.
        case 'here': return { type: 'here', answered: flag(raw.answered), camera: flag(raw.camera), mic: flag(raw.mic),
          cameraFailed: flag(raw.cameraFailed),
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
    },
  };
}
