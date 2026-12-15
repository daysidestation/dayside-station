import { itemAction } from '../../portable/planEdits.mjs';
import { ParticipantRef } from '../../portable/ParticipantRef.mjs';
import { resolveParticipants } from './resolveParticipants.mjs';
import { launchEntryOf } from './launchEntries.mjs';
import { OccurrenceId } from '../domain/ids.mjs';
import { agendaOccurrenceKey, assertReturnTarget } from '../domain/services/launchScope.mjs';

const WRITTEN_LIST = 'agenda-plan/v2';

const fail = (code, message) => { throw Object.assign(new Error(message), {code}); };

/** A decoded reference's occurrence, and the legacy plan id its written list is read by. */
function occurrenceOf(decoded) {
  const occurrence = OccurrenceId.parse(decoded.occurrenceId);
  // A further meeting of a day has no written list (and no legacy scope) until the series cutover.
  if (occurrence.sequence) fail('launch_not_found', 'Plan unavailable');
  return {occurrence, planId: occurrence.legacyScopeId()};
}

/**
 * The launch capability's view of one resolved launch source: its people as a
 * roster keyed by participant reference, every one selected, and its parameters
 * (`perParticipant` keyed by the same references) where the capability passes
 * settings. Renamed and reshaped with the launch context (Phase 9).
 */
export function providerSource({entry, launch}) {
  // A plain row seats nobody: its target passes through to the surface's ordinary action.
  if (launch.plain) {
    return {plain: true, action: launch.action, target: launch.target, returnTo: launch.returnTo, sourceLabel: launch.source.label};
  }
  const roster = launch.participants.map(({ref, display}) => {
    const participant = ParticipantRef.parse(ref);
    return {key: ref, participant_id: participant.runtimeId(), identity: {kind: participant.kind, id: participant.id}, display};
  });
  return {
    scope: entry.scope,
    roster,
    selector: {schema: 'participant-selector/v1', mode: 'all'},
    action: launch.action,
    target: launch.target,
    consumer: launch.itemType,
    settings: launch.parameters,
    returnTo: launch.returnTo,
    sourceLabel: launch.source.label,
    provenance: entry.provenance,
  };
}

/**
 * ILaunchSource for the launch capability (a thin adapter): it authorises the
 * retained scope, and resolves a launch reference through ResolveLaunchSource.
 * Staleness is semantic: the item must still be on the current list with the same
 * action; a planner edit between menu and tap does not refuse the tap.
 */
export class AgendaParticipantContextProvider {
  id = 'agenda';

  /**
   * `onLaunched({householdId, occurrenceId})` handles the launch context's ItemLaunched for an
   * occurrence's item (MarkOccurrenceLaunched), for a plain row and a participant row alike.
   * `lifetime({householdId, occurrenceId})` answers the launch context's retention question
   * (DescribeLaunchLifetime); `resumeAcross({householdId, seriesId})` says whether the series
   * resumes an item's launch across occurrences (H10). The launch store is the launch
   * context's own: a `store` argument is still accepted from older callers and ignored.
   */
  constructor({repository, codec, authorize, launchSource, directory = null, onLaunched = null, lifetime = null, resumeAcross = null}) {
    if (!repository || !codec || typeof authorize !== 'function' || !launchSource?.execute || !launchSource?.resolveEntry || (onLaunched !== null && typeof onLaunched !== 'function')
      || (lifetime !== null && typeof lifetime !== 'function') || (resumeAcross !== null && typeof resumeAcross !== 'function')) {
      throw Error('Agenda provider dependencies required');
    }
    Object.assign(this, {repository, codec, authorize, launchSource, directory, onLaunched, lifetime, resumeAcross});
  }

  /** Retention (H10): when the ref's occurrence closed, when the next one rolls over, and whether its series resumes across them. */
  async launchLifetime(ref) {
    if (!this.lifetime) return null;
    const decoded = this.codec.decode(ref);
    return this.lifetime({householdId: decoded.householdId, occurrenceId: OccurrenceId.parse(decoded.occurrenceId)});
  }

  /** ItemLaunched: the ref's occurrence records that one of its items was launched. */
  async itemLaunched(ref) {
    if (!this.onLaunched) return;
    const decoded = this.codec.decode(ref);
    const occurrenceId = OccurrenceId.parse(decoded.occurrenceId);
    // A further meeting of a day has no written list to launch from until the series cutover.
    if (occurrenceId.sequence) return;
    await this.onLaunched({householdId: decoded.householdId, occurrenceId});
  }

  async authorizeAccess(ref, {viewer, action}) {
    const decoded = this.codec.decode(ref);
    if (decoded.action !== action) fail('invalid_participant_launch_ref', 'Action mismatch');
    const {occurrence, planId} = occurrenceOf(decoded);
    const found = await this.repository.readPlan({householdId:decoded.householdId, planId});
    const plan = found?.document;
    if (!plan || plan.household_id !== decoded.householdId || plan.schema !== WRITTEN_LIST || plan.series_id !== occurrence.seriesId || plan.meeting_on !== occurrence.date) {
      fail('launch_not_found', 'Plan unavailable');
    }
    if (!await this.authorize({householdId:decoded.householdId, seriesId:plan.series_id, planId, itemUid:decoded.itemId, action, viewer})) {
      fail('authorization_denied', 'Agenda authority required');
    }
    // The scope keeps its legacy spelling, so a v1 and a v2 reference to one item share one scope.
    const scopeKey = JSON.stringify([decoded.householdId, plan.series_id, planId, decoded.itemId, action]);
    return {
      scope_key: scopeKey,
      occurrence_key: agendaOccurrenceKey(decoded.householdId, occurrence),
      // Resume is by series and item (H10), across occurrences only when the series asks for it.
      resume_key: JSON.stringify([decoded.householdId, plan.series_id, decoded.itemId, action]),
      resume_across: this.resumeAcross ? await this.resumeAcross({householdId: decoded.householdId, seriesId: plan.series_id}) === true : false,
      // A launch that could never be read back is refused before anything is written (F1b).
      verify_return_to: (target) => assertReturnTarget(scopeKey, target, [action]),
    };
  }

  async resolve(ref, {viewer}) {
    const data = this.codec.decode(ref);
    const {occurrence, planId} = occurrenceOf(data);
    const found = await this.repository.readPlan({householdId:data.householdId, planId});
    if (found?.document) this.repository.assertWritable?.({householdId:data.householdId, seriesId:found.document.series_id});
    const launch = await this.launchSource.execute({householdId:data.householdId, occurrenceId:occurrence, itemId:data.itemId, action:data.action, viewer});
    return providerSource({entry: launchEntryOf(found.document, data.itemId), launch});
  }

  /** Everyone on a list resolves (the planner's check, not the launch's: a launch drops who does not). */
  async validateRoster(plan) { return resolveParticipants({plan, directory:this.directory}); }

  /** A draft's item, resolved the way a launch resolves it. Admin authority and structure are already checked. */
  async resolveDraft({plan, itemUid, viewer}) {
    const entry = launchEntryOf(plan, itemUid);
    if (!entry || !entry.binding || itemAction(entry.item) !== entry.binding.action) {
      fail('invalid_participant_launch_ref', 'Activity binding unavailable');
    }
    const launch = await this.launchSource.resolveEntry({entry, action: entry.binding.action, viewer});
    return providerSource({entry, launch});
  }

  /** A draft item's target, as the launch would resolve it (the planner's setup check). */
  resolveTarget(input) { return this.launchSource.resolveTarget(input); }
}

/** Adapter for AgendaPlanningService's Admin-only activity validation port. */
export function createAgendaActivityValidator({provider, setupResolver}) {
  if (!provider || !setupResolver || typeof provider.validateRoster !== 'function' || typeof provider.resolveTarget !== 'function' || typeof setupResolver.registry?.resolve !== 'function') throw Error('Provider, setup resolver and consumer registry required');
  return async ({plan, viewer}) => {
    const errors = [];
    try { await provider.validateRoster(plan); }
    catch (error) {
      if (['service_unavailable','prepared_artifact_unavailable'].includes(error.code)) throw error;
      return {valid:false,errors:[{field:error.field || 'participants',message:error.message,code:error.code}]};
    }
    for (const item of plan.list?.sections.flatMap(section=>section.items) ?? []) {
      const action=itemAction(item) || (item.list ? 'list' : null);
      if (!action || plan.activity_settings[item.uid]) continue;
      try {
        const target=await provider.resolveTarget({item,action,viewer});
        if (setupResolver.registry.resolve({target,action})) errors.push({field:`activity_settings.${item.uid}`,message:'Participant setup is required for this activity',code:'participant_setup_required'});
      } catch (error) {
        if (['service_unavailable','prepared_artifact_unavailable'].includes(error.code)) throw error;
        errors.push({field:`list.items.${item.uid}`,message:error.message,code:error.code});
      }
    }
    for (const itemUid of Object.keys(plan.activity_settings)) {
      try {
        const resolvedSource = await provider.resolveDraft({plan, itemUid, viewer});
        await setupResolver.resolve({resolvedSource, viewer});
      } catch (error) {
        if (['service_unavailable', 'prepared_artifact_unavailable'].includes(error.code)) throw error;
        const sourceField = error.field;
        let field;
        if (sourceField === 'participants' || sourceField?.startsWith('participants.')) field = sourceField;
        else if (sourceField === 'selector') field = `activity_settings.${itemUid}.participants`;
        else if (sourceField === 'selector.keys' || sourceField?.startsWith('selector.keys.')) field = `activity_settings.${itemUid}.participants.ids${sourceField.slice('selector.keys'.length)}`;
        else if (sourceField === 'audience') field = `activity_settings.${itemUid}.participants`;
        else if (sourceField === 'selector.mode') field = `activity_settings.${itemUid}.participants.mode`;
        else field = `activity_settings.${itemUid}${sourceField ? `.${sourceField}` : ''}`;
        errors.push({field, message:error.message, code:error.code});
      }
    }
    return {valid:errors.length === 0, errors};
  };
}
