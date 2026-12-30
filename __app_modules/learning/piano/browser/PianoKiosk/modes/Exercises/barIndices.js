/**
 * TWO WAYS TO COUNT BARS. The engraver's `measures` list has one entry per bar with a note in it, so a bar of rests is
 * skipped: a Learn plan, a learner's record and a chosen range all count on that list ("plan bars"). The file, the
 * fingerings and the companion screen count every bar ("file bars"). The two are the same until a piece rests for whole
 * bars; after that they differ, and a plan bar read as a file bar opens the wrong music, or bars with nothing to play.
 *
 * A `barIndices` list is the file bar of each plan bar, and null when the counts agree.
 */
export function barIndicesOf(measures) {
  const list = Array.isArray(measures) ? measures : [];
  const indices = list.map((measure, plan) => (Number.isInteger(measure?.index) ? measure.index : plan));
  return indices.some((file, plan) => file !== plan) ? indices : null;
}

/** The file's bar for a plan bar. */
export const fileBar = (barIndices, plan) => barIndices?.[plan] ?? plan;

/** The plan's bar for a file bar that holds a note. A bar the plan skips keeps its file number. */
export function planBar(barIndices, file) {
  const plan = barIndices ? barIndices.indexOf(file) : -1;
  return plan < 0 ? file : plan;
}

/** An engraved layout whose steps and ties count plan bars, as its `measures` list does. The same object when the counts agree. */
export function layoutInPlanBars(layout) {
  const barIndices = barIndicesOf(layout?.measures);
  if (!barIndices) return layout;
  const renumber = (item) => ({ ...item, measure: planBar(barIndices, item.measure) });
  return { ...layout, steps: (layout.steps ?? []).map(renumber), ties: (layout.ties ?? []).map(renumber) };
}
