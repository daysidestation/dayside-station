/**
 * What one meeting is: the series as it stands, with the date's one-off
 * changes laid over it (O1, O8). Pure, and it never throws on what a date
 * names (H9): anything that no longer fits is reported in `diagnostics[]` for
 * the planner, and the meeting still resolves.
 *
 * resolve({series, occurrence, latestHeld?, display?, describe?, sequences?, recent?})
 *   → {occurrenceId, effectiveDate, origin, basis, state, closed, title, note,
 *      displayStart, items[], participants[], diagnostics[]}
 *
 *   - `latestHeld`: the latest held record's `played` (an Occurrence, a
 *     HeldRecord, or `{played}`), whose cursors the rules continue from;
 *   - `display`: ref string → display, from the directory; a ref it does not
 *     know is dropped with a diagnostic (H6);
 *   - `describe(item)`: the item type's descriptor or null; launchability is
 *     derived from it, never from a name (H4). One that throws is reported
 *     (`describe_failed`) and the item resolves without it;
 *   - `sequences`: item id → the ordered entries of a `next` rule's container;
 *   - `recent`: item id → recent values, newest first (for `used_recently`).
 *
 * The O8 merge table:
 *   - a series item deleted: its change goes inert and is reported (kept, so
 *     undoing the delete restores it); a renamed one is found by its alias;
 *   - retitled: the id is stable and the change follows;
 *   - target or type changed: a `once` selection still wins; parameters
 *     written for another item type are ignored and reported. Parameters are
 *     stamped with their item type when written (ApplyCommands, OneOffItem),
 *     so untagged ones are only ever the series' own;
 *   - reordered: placements follow their anchors; a missing anchor puts the
 *     item at the end of its section, reported;
 *   - a default changed: keys the date overrode stick, the rest follow;
 *   - a standing member removed: their `away` entry and parameters go inert;
 *   - someone added becomes standing: harmless (sets);
 *   - a held date: never affected; it resolves to what it froze.
 *
 * An item listed but off on a date still shows the value its rule gives
 * there, as the legacy planner did; it plays nothing and moves no cursor.
 *
 * Items on a date are listed by the occurrence's own date (its id date), so a
 * moved meeting keeps its items.
 */
import { ParticipantRef } from '../ids.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { ParameterSet } from '../value-objects/ParameterSet.mjs';
import { effectiveAudience } from './effectiveAudience.mjs';
import { evaluateRule, usedRecently } from './selectionRules.mjs';

function playedOfLatest(latestHeld) {
  if (!latestHeld) return {};
  if (latestHeld.held?.played) return latestHeld.held.played;
  return latestHeld.played ?? {};
}

function displayOf(display, ref) {
  if (!display) return { known: true, value: null };
  const value = display instanceof Map ? display.get(ref) : display[ref];
  return { known: value !== undefined && value !== null, value: value ?? null };
}

function launchabilityOf(entry, describe, diagnostics) {
  if (!entry.target && !entry.itemType) return 'none';
  let descriptor = null;
  try {
    descriptor = describe ? describe(entry) : null;
  } catch (error) {
    // The type could not be described: the item resolves as it is, without a participant launch.
    diagnostics.push({ code: 'describe_failed', itemId: entry.itemId, message: error?.message ?? null });
  }
  if (descriptor?.participants) return 'participant';
  return entry.target ? 'plain' : 'none';
}

/** The item's parameters for the date: series defaults, then the date's, for the people it is for. */
function parametersFor({ itemId, itemType, defaults, override, audience, known, diagnostics }) {
  let base = defaults ?? ParameterSet.empty({ itemType: itemType ?? undefined });
  if (itemType && base.itemType && base.itemType !== itemType) {
    diagnostics.push({ code: 'parameters_ignored', itemId, field: 'defaults', value: base.itemType });
    base = ParameterSet.empty({ itemType });
  }
  if (override) {
    if (itemType && override.itemType && override.itemType !== itemType) {
      diagnostics.push({ code: 'parameters_ignored', itemId, field: 'parameters', value: override.itemType });
    } else {
      for (const ref of Object.keys(override.perParticipant)) {
        if (!known.has(ref)) diagnostics.push({ code: 'parameters_inert', itemId, ref });
      }
      base = base.merge(override);
    }
  }
  return base.forParticipants(audience);
}

/** Lays `pending` entries into `sections` by placement (O4), anchors first; reports what fell to the end. */
function place(sections, pending, diagnostics) {
  const where = (sectionId, itemId) => {
    if (sectionId === null) return sections.at(-1);
    const found = sections.find((section) => section.id === sectionId);
    if (found) return found;
    diagnostics.push({ code: 'placement_section_missing', itemId, section: sectionId });
    return sections.at(-1);
  };
  const locate = (anchor) => {
    for (const section of sections) {
      const index = section.entries.findIndex((entry) => entry.itemId === anchor);
      if (index >= 0) return { section, index };
    }
    return null;
  };
  let queue = [...pending];
  while (queue.length) {
    const waiting = [];
    for (const { entry, placement } of queue) {
      const after = placement.after;
      if (after === 'start') where(placement.section, entry.itemId).entries.unshift(entry);
      else if (after === 'end') where(placement.section, entry.itemId).entries.push(entry);
      else {
        const found = locate(String(after));
        if (found) found.section.entries.splice(found.index + 1, 0, entry);
        else waiting.push({ entry, placement });
      }
    }
    if (waiting.length === queue.length) {
      const [first, ...rest] = waiting;
      diagnostics.push({ code: 'placement_anchor_missing', itemId: first.entry.itemId, anchor: String(first.placement.after) });
      where(first.placement.section, first.entry.itemId).entries.push(first.entry);
      queue = rest;
    } else {
      queue = waiting;
    }
  }
}

function frozen(occurrence) {
  const held = occurrence.held;
  return {
    occurrenceId: occurrence.id,
    effectiveDate: occurrence.effectiveDate,
    origin: occurrence.origin,
    basis: occurrence.basis,
    state: occurrence.status,
    closed: true,
    title: occurrence.title,
    note: occurrence.note,
    displayStart: occurrence.displayStart,
    items: held ? held.items.map((item) => ({ ...item })) : [],
    participants: held ? held.participants.map((entry) => ({ ...entry })) : [],
    diagnostics: [],
  };
}

export const OccurrenceResolver = Object.freeze({
  resolve({ series, occurrence, latestHeld = null, display = null, describe = null, sequences = {}, recent = {} }) {
    if (occurrence.isClosed) return frozen(occurrence);
    const diagnostics = [];
    const date = LocalDate.parse(occurrence.id.date);
    const standing = series.standing;
    const standingSet = new Set(standing);
    const presence = occurrence.presence;
    for (const ref of presence.away) {
      if (!standingSet.has(ref)) diagnostics.push({ code: 'presence_inert', ref });
    }
    const people = [];
    for (const ref of effectiveAudience({ standing, presence })) {
      const key = ref.toString();
      const shown = displayOf(display, key);
      if (!shown.known) {
        diagnostics.push({ code: 'participant_unresolved', ref: key });
        continue;
      }
      people.push({ ref: key, display: shown.value });
    }
    const present = people.map((entry) => entry.ref);
    const presentSet = new Set(present);
    const known = new Set([...standing, ...presence.added]);
    const cursors = playedOfLatest(latestHeld);
    const turns = standing.filter((ref) => !display || displayOf(display, ref).known).map((ref) => ({ ref, here: presentSet.has(ref) }));

    // The date's changes, by the id each series item is known by now.
    const changes = new Map();
    for (const [key, change] of occurrence.itemChanges) {
      const canonical = series.canonicalItemId(key);
      if (!series.item(canonical)) {
        diagnostics.push({ code: 'change_inert', itemId: key, reason: 'item_deleted' });
        continue;
      }
      if (!changes.has(canonical) || canonical === key) changes.set(canonical, change);
    }

    const sections = series.sections.length
      ? series.sections.map((section) => ({ id: section.id, title: section.title, entries: [] }))
      : [{ id: null, title: null, entries: [] }];
    const pending = [];

    if (occurrence.basis === 'template') {
      for (const section of series.sections) {
        const target = sections.find((entry) => entry.id === section.id);
        for (const itemId of section.items) {
          const template = series.item(itemId);
          const availability = template.availability.stateOn(date);
          if (availability === 'absent') continue;
          const key = template.id.toString();
          const change = changes.get(key) ?? null;
          let state = availability;
          let value = template.target;
          let source = 'series';
          let flags = [];
          if (change?.selection) {
            value = change.selection.value;
            source = change.selection.mode;
            if (usedRecently(template.rule, value, recent[key])) flags = ['used_recently'];
          } else {
            // An item listed off still shows what its rule would give (greyed in the planner); only an `on` one moves its cursor.
            const evaluated = evaluateRule(template.rule, { cursor: cursors[key]?.cursor ?? null, itemValue: template.target, people: turns, sequence: sequences[key] ?? [] });
            if (evaluated.off) state = 'off';
            else {
              value = evaluated.value;
              source = 'rule';
              flags = evaluated.flags;
            }
          }
          if (change?.hidden) state = 'hidden';
          const audience = (change?.audience ?? template.audience).apply(present.map((ref) => ParticipantRef.parse(ref))).map(String);
          const entry = {
            itemId: key,
            scope: 'series',
            section: section.id,
            title: template.title,
            label: template.label,
            target: value,
            action: template.action,
            itemType: template.itemType,
            options: template.options,
            ruleKind: template.rule.kind,
            state,
            value,
            source,
            flags,
            audience,
            parameters: parametersFor({ itemId: key, itemType: template.itemType, defaults: template.defaults, override: change?.parameters ?? null, audience, known, diagnostics }),
          };
          entry.launchability = launchabilityOf(entry, describe, diagnostics);
          if (change?.placement) pending.push({ entry, placement: change.placement });
          else target.entries.push(entry);
        }
      }
    }

    for (const oneOff of occurrence.oneOffItems) {
      const key = oneOff.id.toString();
      const audience = oneOff.audience.apply(present.map((ref) => ParticipantRef.parse(ref))).map(String);
      const entry = {
        itemId: key,
        scope: 'occurrence',
        section: oneOff.placement.section,
        title: oneOff.title,
        label: oneOff.label,
        target: oneOff.target,
        action: oneOff.action,
        itemType: oneOff.itemType,
        options: null,
        ruleKind: null,
        state: 'on',
        value: oneOff.target,
        source: 'occurrence',
        flags: [],
        audience,
        parameters: parametersFor({ itemId: key, itemType: oneOff.itemType, defaults: null, override: oneOff.parameters, audience, known, diagnostics }),
      };
      entry.launchability = launchabilityOf(entry, describe, diagnostics);
      pending.push({ entry, placement: oneOff.placement });
    }

    place(sections, pending, diagnostics);
    const items = sections.flatMap((section) => section.entries.map((entry) => ({ ...entry, section: section.id })));

    return {
      occurrenceId: occurrence.id,
      effectiveDate: occurrence.effectiveDate,
      origin: occurrence.origin,
      basis: occurrence.basis,
      state: occurrence.status,
      closed: false,
      title: occurrence.title ?? series.title,
      note: occurrence.note,
      displayStart: occurrence.displayStart ?? series.displayStart,
      items,
      participants: people,
      diagnostics,
    };
  },
});
