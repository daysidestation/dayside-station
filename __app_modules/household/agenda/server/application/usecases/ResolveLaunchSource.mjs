import { resolveLaunchSource } from '../../domain/services/LaunchSourceResolver.mjs';
import { isItemTypeCatalog, launchabilityOf } from '../ports/IItemTypeCatalog.mjs';
import { isParticipantDirectory } from '../ports/IParticipantDirectory.mjs';

const refuse = (code, message) => { throw Object.assign(new Error(message), {code}); };

/**
 * The agenda as a launch source (C1): an occurrence's item, resolved into the
 * launch payload's people and parameters, with no item-specific code. Host
 * authority is part of the input (M5). Hard failures throw (Y4); a person who no
 * longer resolves is dropped and logged, and a stale parameter launches with its
 * declared default and comes back in `degraded` (owner rulings).
 *
 * Ports: `items` (`read({householdId, occurrenceId, itemId})`, an occurrence's item
 * as a launch entry), `catalog` (IItemTypeCatalog), `directory`
 * (IParticipantDirectory), `resolveTarget({item, action, viewer})` and
 * `authorize({householdId, seriesId, viewer})`.
 */
export class ResolveLaunchSource {
  constructor({items, catalog, directory, resolveTarget, authorize, logger = console}) {
    if (!items?.read || !isItemTypeCatalog(catalog) || !isParticipantDirectory(directory) || typeof resolveTarget !== 'function' || typeof authorize !== 'function') {
      throw new Error('ResolveLaunchSource dependencies required');
    }
    Object.assign(this, {items, catalog, directory, resolveTarget, authorize, logger});
  }

  /**
   * `{occurrenceId, itemId, action, viewer}` → LaunchSource plus the `target` and `itemType` it
   * launches. A plain item (no item type takes participants for it) resolves as
   * `{plain: true, action, target, source, returnTo}`: the launch passes its target through to
   * the surface's ordinary action and seats nobody. A closed or stand-in meeting launches
   * nothing, plain or not: the screen refreshes its menu, as it does for any launch.
   */
  async execute({householdId, occurrenceId, itemId, action, viewer}) {
    const entry = await this.items.read({householdId, occurrenceId, itemId});
    if (!entry) {
      refuse('launch_not_found', 'Item unavailable');
    }
    await this.assertHost({entry, viewer});
    if (entry.closed) {
      refuse('agenda_not_launchable', 'This meeting is closed');
    }
    if (!entry.launchable) {
      refuse('agenda_not_launchable', 'This meeting is not the current one');
    }
    const resolved = await this.describe({entry, action, viewer});
    if (launchabilityOf(resolved.description) !== 'participant') {
      return {plain: true, action, target: resolved.target, source: entry.source, returnTo: entry.returnTo};
    }
    return this.resolveEntry({entry, action, viewer, resolved});
  }

  async describe({entry, action, viewer}) {
    if (entry.action !== action) {
      refuse('invalid_participant_launch_ref', 'Action mismatch');
    }
    const target = await this.resolveTarget({item: entry.item, action, viewer});
    return {target, description: this.catalog.describe(target, action)};
  }

  /** The same resolution for an entry already in hand (the planner's check of a draft). */
  async resolveEntry({entry, action, viewer, resolved = null}) {
    const {target, description} = resolved ?? await this.describe({entry, action, viewer});
    if (launchabilityOf(description) !== 'participant') {
      refuse('not_participant_item', 'This item takes no participants');
    }
    if (entry.unnamed?.length) {
      this.logger.warn?.('agenda.participant.unnamed', {itemId: entry.itemId, count: entry.unnamed.length});
    }
    const display = await this.directory.display({householdId: entry.householdId, refs: entry.standing});
    const source = resolveLaunchSource({
      item: {
        itemId: entry.itemId,
        action,
        source: entry.source,
        returnTo: entry.returnTo,
        standing: entry.standing,
        presence: entry.presence,
        audience: entry.audience,
        parameters: this.storedParameters(entry, description),
      },
      descriptor: description,
      display,
    });
    for (const warning of source.warnings ?? []) {
      this.logger.warn?.('agenda.participant.unresolved', {itemId: entry.itemId, ref: warning.ref});
    }
    for (const degraded of source.degraded ?? []) {
      this.logger.warn?.('agenda.launch.parameter_degraded', {itemId: entry.itemId, field: degraded.field, reason: degraded.reason});
    }
    return {...source, target, action, itemType: {id: description.id, version: description.version}};
  }

  /**
   * The item's stored parameters as a parameter set. Until they are stored as one,
   * a binding's settings are its type's version-0 parameters (its own document,
   * keyed by the agenda's people entries): the type re-keys them by participant
   * reference and migrates them to its schema. A type that declares no schema
   * takes no parameters.
   */
  storedParameters(entry, description) {
    const legacy = entry.legacyParameters;
    if (!legacy || description.schemaVersion < 1) {
      return null;
    }
    if (legacy.itemType?.id !== description.id) {
      return {itemType: legacy.itemType?.id, schemaVersion: description.schemaVersion, item: {}, perParticipant: {}};
    }
    const rekeyed = this.catalog.rekeyLegacyParameters({itemType: legacy.itemType, parameters: legacy.parameters, keyMap: legacy.keyMap});
    const migrated = description.migrate({itemType: description.id, schemaVersion: 0, item: rekeyed, perParticipant: {}}, 0);
    // A key the re-keying could not map (a person away from this date, a nameless
    // seat) is no participant reference: it is dropped, not allowed to fail the launch.
    const refs = new Set(Object.values(legacy.keyMap ?? {}));
    const perParticipant = Object.fromEntries(Object.entries(migrated?.perParticipant ?? {}).filter(([key]) => refs.has(key)));
    const dropped = Object.keys(migrated?.perParticipant ?? {}).filter((key) => !refs.has(key));
    if (dropped.length) {
      this.logger.debug?.('agenda.launch.parameters_unmapped', {itemId: entry.itemId, keys: dropped});
    }
    return {...migrated, perParticipant};
  }

  async assertHost({entry, viewer}) {
    if (!await this.authorize({householdId: entry.householdId, seriesId: entry.seriesId, viewer})) {
      refuse('authorization_denied', 'Host authority required');
    }
  }
}
