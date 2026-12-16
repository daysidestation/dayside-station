import { itemAction, itemActions } from '../../portable/planEdits.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';

const WRITTEN_LIST = 'agenda-plan/v2';

/**
 * The list's content id and, for a written list, the occurrence its launch
 * references name. A weekly plan (retired) is no occurrence.
 */
function listIds(plan) {
  if (plan.schema === WRITTEN_LIST) {
    // A bonus meeting's list names its sequence in its plan id (`occ-<date>-<n>`).
    const occurrence = OccurrenceId.tryParse(plan.plan_id, {seriesId: plan.series_id}) ?? OccurrenceId.of(plan.series_id, plan.meeting_on);
    return {sourceId: AgendaContentId.forOccurrence(occurrence).toString(), occurrence};
  }
  return {sourceId: AgendaContentId.forPlan(plan.series_id, plan.plan_id).toString(), occurrence: null};
}

/**
 * The list the menu projector is given: a row the plan names in
 * `sequence_unavailable` (its content source failed, so it has nothing to name)
 * is named by a stand-in that only gives it a menu row; the row is shown
 * disabled. The list is not changed.
 */
function withUnplayable(plan) {
  const {list} = plan;
  const named = new Set(plan.sequence_unavailable ?? []);
  const unplayable = new Set();
  const sections = list.sections.map((section) => ({...section, items: section.items.map((item) => {
    if (!named.has(item.uid) || itemActions(item).length || item.list || item.android || item.input) return item;
    unplayable.add(item.uid);
    return {...item, input: `agenda-unplayable:${item.uid}`};
  })}));
  return {list: unplayable.size ? {...list, sections} : list, unplayable};
}

function disable(row) {
  row.disabled = true;
  row.actions = {};
  delete row.android;
  delete row.launchIntent;
}

/** "<title> · Sun Dec 13" for a list written per meeting date; "<title> — <week>" for a weekly plan. */
function menuTitle({plan, label, preview}) {
  const suffix = preview ? ' (Preview)' : '';
  if (label) {
    return `${plan.title} · ${label}${suffix}`;
  }
  return `${plan.title} — ${plan.scheduled_on || plan.week_of}${suffix}`;
}

/**
 * Projects launch references onto a list's rows. One path (H4): every row of a
 * current written list carries one launch reference, for every host surface
 * alike. The launch seats the date's people with their settings where an item
 * type takes participants, and passes a plain row's target through to the
 * surface's ordinary action, which the row keeps. No row carries people.
 */
export class AgendaMenuProjector {
  /** `catalog` (IItemTypeCatalog, optional): a target whose item type cannot be told is left plain. */
  constructor({listProjector, codec, resolveTarget, catalog = null, logger = console}) {
    if (!listProjector?.project || !codec?.encode || typeof resolveTarget !== 'function' || (catalog !== null && typeof catalog?.describe !== 'function')) throw new Error('Agenda projection dependencies required');
    Object.assign(this, {listProjector, codec, resolveTarget, catalog, logger});
  }

  /**
   * `participantLaunchVersion` is accepted from older callers and no longer changes a row.
   * `launchable: false` (a stand-in list that is not the current meeting) leaves every row plain.
   */
  async project({plan, viewer, preview = false, label = null, launchable = true}) {
    const {sourceId, occurrence} = listIds(plan);
    const {list: projected, unplayable} = withUnplayable(plan);
    const menu = await this.listProjector.project({list:projected, sourceId, order:'authored'});
    const byUid = new Map(plan.list.sections.flatMap(section => section.items).map(item => [item.uid,item]));
    for (const row of menu.items) {
      const item = byUid.get(row.metadata?.uid);
      const action = itemAction(item);
      if (preview || unplayable.has(item?.uid)) { disable(row); continue; }
      if (!action) {
        if ((item.list || item.android) && !plan.activity_settings?.[item.uid]) continue;
        disable(row); continue;
      }
      try {
        // The row's target must resolve, and its item type be told (an ambiguous or stale declaration
        // throws), for the row to launch; which way it launches (plain or with people) is the launch's.
        const target = await this.resolveTarget({item,action,viewer});
        this.catalog?.describe(target, action);
      } catch (error) {
        // The row still plays its ordinary action; nothing is seated on it.
        this.logger.warn?.('agenda.projection.target_unavailable', {itemUid:item.uid, planId:plan.plan_id, code:error.code || 'target_unavailable'});
        continue;
      }
      // A weekly plan (retired) is not an occurrence, so it is no launch source.
      if (!launchable || !occurrence) continue;
      // (occurrence, item, action) only (F2): a background rewrite of the list leaves the reference as it was.
      const ref = this.codec.encode({householdId: plan.household_id, occurrenceId: occurrence, itemId: item.uid, action});
      row.participantLaunches = {[action]: {schema:'participant-launch-ref/v1', provider:'agenda', ref}};
    }
    return {...menu, title:menuTitle({plan, label, preview}), preview};
  }
}
