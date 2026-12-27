/**
 * Whether an activity can go to another screen. An activity says what may be done to it in a `controlTarget` context
 * that points at itself; `move` is one of those actions. One that lists its actions without `move` is lost when the
 * screen changes: an exercise, a game, a recording. One that lists none says nothing about moving.
 */
const context = (activityId, actions) => ({ schema: 'controlTarget', version: 1, payload: { activityId, actions } });

/** For an activity that would be lost by moving: it takes no action from outside. */
export const staysHere = activityId => context(activityId, []);

export const keepsScreen = (activities = []) => activities.some(({ id, contexts = [] }) => {
  const own = contexts.filter(({ schema, payload }) => schema === 'controlTarget' && payload.activityId === id);
  return own.length > 0 && !own.some(({ payload }) => payload.actions.includes('move'));
});
