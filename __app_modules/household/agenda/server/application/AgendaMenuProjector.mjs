import { hashValue } from '../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { itemAction } from '../../portable/planEdits.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';
import { launchabilityOf } from './ports/IItemTypeCatalog.mjs';

const WRITTEN_LIST = 'agenda-plan/v2';

/**
 * The list's content id and the plan id its launch references carry: a written
 * list is its occurrence (scoped by series, since its plan id is unique only in
 * the series); a weekly plan is its own household-wide plan id.
 */
function listIds(plan) {
  if (plan.schema === WRITTEN_LIST) {
    const occurrence = OccurrenceId.of(plan.series_id, plan.meeting_on);
    return {sourceId: AgendaContentId.forOccurrence(occurrence).toString(), launchPlanId: occurrence.legacyScopeId()};
  }
  return {sourceId: AgendaContentId.forPlan(plan.series_id, plan.plan_id).toString(), launchPlanId: plan.plan_id};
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
 * Projects launch references onto a list's rows. One path (H4): a row whose
 * target an item type takes participants for carries one launch reference, for
 * every host surface alike; the launch seats the date's people with their
 * settings. A plain row keeps its ordinary action. No row carries people.
 */
export class AgendaMenuProjector {
  constructor({listProjector, codec, resolveTarget, catalog, logger = console}) {
    if (!listProjector?.project || !codec?.encode || typeof resolveTarget !== 'function' || !catalog?.describe) throw new Error('Agenda projection dependencies required');
    Object.assign(this, {listProjector, codec, resolveTarget, catalog, logger});
  }

  /**
   * `participantLaunchVersion` is accepted from older callers and no longer changes a row.
   * `launchable: false` (a stand-in list that is not the current meeting) leaves every row plain.
   */
  async project({plan, viewer, preview = false, label = null, launchable = true}) {
    const {sourceId, launchPlanId} = listIds(plan);
    const menu = await this.listProjector.project({list:plan.list, sourceId, order:'authored'});
    const byUid = new Map(plan.list.sections.flatMap(section => section.items).map(item => [item.uid,item]));
    for (const row of menu.items) {
      const item = byUid.get(row.metadata?.uid);
      const action = itemAction(item);
      if (preview) { disable(row); continue; }
      if (!action) {
        if ((item.list || item.android) && !plan.activity_settings?.[item.uid]) continue;
        disable(row); continue;
      }
      let target, description;
      try {
        target = await this.resolveTarget({item,action,viewer});
        description = this.catalog.describe(target, action);
      } catch (error) {
        // The row still plays its ordinary action; nothing is seated on it.
        this.logger.warn?.('agenda.projection.target_unavailable', {itemUid:item.uid, planId:plan.plan_id, code:error.code || 'target_unavailable'});
        continue;
      }
      // A weekly plan (retired) is not an occurrence, so it is no launch source.
      if (!launchable || launchabilityOf(description) !== 'participant' || plan.schema !== WRITTEN_LIST) continue;
      const ref = this.codec.encode({
        householdId: plan.household_id,
        planId: launchPlanId,
        itemUid: item.uid,
        revision: plan.revision,
        action,
        targetDigest: hashValue(target),
      });
      row.participantLaunches = {[action]: {schema:'participant-launch-ref/v1', provider:'agenda', ref}};
    }
    return {...menu, revision:plan.revision, title:menuTitle({plan, label, preview}), preview};
  }
}
