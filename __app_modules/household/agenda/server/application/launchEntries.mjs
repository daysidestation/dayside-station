import { itemAction } from '../../portable/planEdits.mjs';
import { formatMeetingLabel } from '../../portable/labels.mjs';
import { ParticipantRef } from '../../portable/ParticipantRef.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';

/** The occurrence ids a screen launches from now: the current meeting's, and the bonus meetings on its day. */
export function shownMeetings(seriesId, meeting) {
  const current = meeting?.current;
  if (!current) {
    return new Set();
  }
  const own = current.occurrenceId ?? OccurrenceId.of(seriesId, current.date).toString();
  return new Set([own, ...(meeting.alsoToday ?? []).map((bonus) => bonus.occurrenceId)]);
}

const WRITTEN_LIST = 'agenda-plan/v2';
const SCOPE_REVISION = 0;

/**
 * One item of a written list as a launch entry: everything ResolveLaunchSource
 * needs, in the agenda's own terms. The list's people are already the date's
 * (standing, less the away, plus the added), so presence carries no deltas here.
 * A nameless slot has no participant reference; it is left out and reported.
 */
export function launchEntryOf(plan, itemUid) {
  const item = plan.list?.sections.flatMap((section) => section.items).find((entry) => entry.uid === itemUid);
  if (!item) {
    return null;
  }
  const binding = plan.activity_settings?.[itemUid] ?? null;
  const refByEntry = new Map();
  const unnamed = [];
  for (const entry of plan.participants ?? []) {
    if (entry.person) {
      refByEntry.set(entry.id, ParticipantRef.fromPerson(entry.person).toString());
    } else {
      unnamed.push(entry.id);
    }
  }
  const selection = binding?.participants;
  const audience = selection?.mode === 'explicit'
    ? {only: (selection.ids ?? []).filter((id) => refByEntry.has(id)).map((id) => refByEntry.get(id))}
    : {all: true};
  const keyMap = Object.fromEntries(refByEntry);
  const written = plan.schema === WRITTEN_LIST;
  // A bonus meeting's list names its sequence in its plan id (`occ-<date>-<n>`).
  const occurrence = written ? (OccurrenceId.tryParse(plan.plan_id, {seriesId: plan.series_id}) ?? OccurrenceId.of(plan.series_id, plan.meeting_on)) : null;
  const contentId = written
    ? AgendaContentId.forOccurrence(occurrence).toString()
    : AgendaContentId.forPlan(plan.series_id, plan.plan_id).toString();
  return {
    householdId: plan.household_id,
    seriesId: plan.series_id,
    itemId: item.uid,
    item,
    action: itemAction(item),
    binding,
    standing: [...refByEntry.values()],
    presence: {away: [], added: []},
    unnamed,
    audience,
    legacyParameters: binding ? {itemType: binding.consumer, parameters: binding.settings ?? {}, keyMap} : null,
    source: {ref: contentId, label: written ? formatMeetingLabel(plan.meeting_on) : `Week of ${plan.week_of}`},
    returnTo: {kind: 'content', content_id: contentId, item_uid: item.uid},
    // The participant context's scope must carry a revision; an occurrence is not
    // versioned, so it is always 0 (F2: no stored revision reaches a launch or a client).
    scope: {provider: 'agenda', id: written ? occurrence.legacyScopeId() : plan.plan_id, revision: SCOPE_REVISION},
    provenance: {
      household_id: plan.household_id, series_id: plan.series_id, plan_id: plan.plan_id,
      item_uid: item.uid, item: structuredClone(item),
    },
  };
}

/**
 * The occurrence items source for ResolveLaunchSource while written lists are
 * the agenda's storage: an occurrence's list is launchable while its meeting is
 * the current one (or a further meeting, a bonus, on the current one's day),
 * its series is active and the occurrence is not closed nor a cancelled bonus
 * (`occurrences`, the IOccurrenceRepository, when wired).
 */
export class WrittenListItems {
  constructor({repository, programs = null, occurrences = null}) {
    if (!repository?.readPlan || !repository?.readSeries) {
      throw new Error('Agenda repository required');
    }
    Object.assign(this, {repository, programs, occurrences});
  }

  async read({householdId, occurrenceId, itemId}) {
    const occurrence = OccurrenceId.parse(String(occurrenceId));
    const found = await this.repository.readPlan({householdId, planId: occurrence.legacyScopeId()});
    const plan = found?.document;
    if (!plan || plan.household_id !== householdId || plan.schema !== WRITTEN_LIST || plan.series_id !== occurrence.seriesId || plan.meeting_on !== occurrence.date) {
      return null;
    }
    const entry = launchEntryOf(plan, itemId);
    if (!entry) {
      return null;
    }
    const {closed, cancelled} = await this.stateOf(householdId, occurrence);
    return {...entry, closed, launchable: !closed && !cancelled && await this.launchable(plan, occurrence)};
  }

  /** Whether the occurrence is closed, and whether it is a cancelled bonus meeting (Phase 9: its list stays stored). */
  async stateOf(householdId, occurrenceId) {
    if (!this.occurrences) {
      return {closed: false, cancelled: false};
    }
    const occurrence = await this.occurrences.get({householdId, occurrenceId});
    return {closed: occurrence.isClosed, cancelled: occurrence.origin === 'extra' && occurrence.status === 'skipped'};
  }

  /**
   * An open list launches while its meeting is the one shown: the current
   * meeting, or a further meeting on its day (a bonus linked "Also tonight"),
   * matched by occurrence id, so a meeting moved onto a bonus's day launches both.
   */
  async launchable(plan, occurrence) {
    const series = await this.repository.readSeries({householdId: plan.household_id, seriesId: plan.series_id});
    if (!series || series.document.status !== 'active' || plan.status !== 'open' || !this.programs) {
      return false;
    }
    const meeting = await this.programs.currentMeeting({householdId: plan.household_id, seriesId: plan.series_id});
    return shownMeetings(plan.series_id, meeting).has(occurrence.toString());
  }
}
