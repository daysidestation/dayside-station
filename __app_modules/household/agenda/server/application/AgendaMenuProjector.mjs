import { hashValue } from '../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { itemAction } from '../../portable/planEdits.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';
import { resolveParticipants } from './resolveParticipants.mjs';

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
 * Interim (until one launch path replaces the plain fallback): a row that plays
 * plain still seats the list's own people. They ride on the open action's
 * `params.participants`, the generic item params an app reads (the content
 * catalog puts item params on the open action), as runtime ids: a bare user id
 * or `guest:<id>`. `binding.participants` picks them: `plan` is everyone,
 * `explicit` is its entry ids.
 */
function seatParticipants(row, binding, entries) {
  const open = row.actions?.open;
  if (!entries || !open || typeof open !== 'object') return null;
  const selection = binding?.participants;
  const chosen = selection?.mode === 'explicit'
    ? entries.filter(entry => selection.ids?.includes(entry.id))
    : entries;
  // An app seats only active named people: an anonymous slot or an archived
  // guest would be refused as an unknown participant, so none are sent.
  const unseatable = chosen.find(entry => !entry.person || entry.active !== true);
  if (unseatable) return unseatable.person ? 'inactive' : 'anonymous';
  row.actions.open = {...open, params: {...open.params, participants: chosen.map(entry => entry.runtimeId)}};
  return null;
}

/** Projects plan-owned runtime references without placing setup or people in catalog metadata. */
export class AgendaMenuProjector {
  constructor({listProjector, codec, resolveTarget, registry, directory = null, logger = console}) {
    if (!listProjector?.project || !codec?.encode || typeof resolveTarget !== 'function' || !registry?.resolve) throw new Error('Agenda projection dependencies required');
    Object.assign(this, {listProjector, codec, resolveTarget, registry, directory, logger});
  }

  /** The list's people as runtime entries, or null (logged) when they cannot be resolved. */
  async participantEntries(plan) {
    if (!this.directory || !Array.isArray(plan.participants)) return null;
    try {
      const entries = await resolveParticipants({plan, directory: this.directory});
      return await Promise.all(entries.map(async entry => ({
        ...entry,
        active: entry.person ? (await this.directory.resolve({householdId: plan.household_id, person: entry.person}))?.active === true : false,
      })));
    } catch (error) {
      this.logger.warn?.('agenda.projection.participants_unresolved', {planId: plan.plan_id, code: error.code ?? null, field: error.field ?? null});
      return null;
    }
  }
  async project({plan, viewer, preview = false, participantLaunchVersion = null, label = null}) {
    const {sourceId, launchPlanId} = listIds(plan);
    const menu = await this.listProjector.project({list:plan.list, sourceId, order:'authored'});
    const byUid = new Map(plan.list.sections.flatMap(section => section.items).map(item => [item.uid,item]));
    // A screen shows every activity and every activity plays. When a participant-aware
    // launch is unavailable (no setup, a stale setup, an older device, an unresolved
    // target, a viewer without host authority) the row keeps its ordinary action and
    // plays as a plain item; only the admin preview is inert.
    const plain = (item, reason, extra = {}) => this.logger.warn?.('agenda.projection.plain_launch', {itemUid:item.uid, planId:plan.plan_id, reason, ...extra});
    // Resolved at most once per projection, and only when a row falls back to plain.
    let entries;
    const seat = async (row, binding) => {
      if (entries === undefined) entries = await this.participantEntries(plan);
      const reason = seatParticipants(row, binding, entries);
      if (reason) this.logger.info?.('agenda.projection.participants_not_seated', {planId: plan.plan_id, uid: row.metadata?.uid ?? null, reason});
    };
    for (const row of menu.items) {
      const item = byUid.get(row.metadata?.uid);
      const action = itemAction(item);
      if (preview) { disable(row); continue; }
      if (!action) {
        if ((item.list || item.android) && !plan.activity_settings?.[item.uid]) continue;
        disable(row); continue;
      }
      const binding = plan.activity_settings?.[item.uid];
      let target, consumer;
      try {
        target = await this.resolveTarget({item,action,viewer});
        consumer = this.registry.resolve({target,action});
      } catch (error) {
        plain(item, 'target_unavailable', {code:error.code || 'target_unavailable'});
        if (binding) await seat(row, binding);
        continue;
      }
      if (!consumer && !binding) continue;
      if (!consumer || !binding || binding.action !== action || binding.consumer?.id !== consumer.id || binding.consumer?.version !== consumer.version) {
        plain(item, !binding ? 'setup_missing' : 'setup_mismatch');
        await seat(row, binding);
        continue;
      }
      if (participantLaunchVersion !== 1) { plain(item, 'device_protocol'); await seat(row, binding); continue; }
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
