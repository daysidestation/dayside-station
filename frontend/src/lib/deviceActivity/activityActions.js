/** The names of the commands an activity takes now, or null when it does not say (an older page, or no permission). */
export function activityActions(entry) {
  const own = (entry?.contexts ?? []).filter(({ schema, payload }) => schema === 'controlTarget' && payload.activityId === entry.id);
  return own.length ? own.flatMap(({ payload }) => payload.actions) : null;
}
