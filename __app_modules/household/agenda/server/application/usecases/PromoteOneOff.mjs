/**
 * Makes an item added to one date part of the series from that date on (O9).
 * It spans two aggregates, so it is one op with two ordered commands: the
 * series gains the item (a series-scope id minted now, the one-off's target,
 * type, audience and parameters as its defaults, listed from the date on, at
 * the same place when its anchor is a series item), then the date drops its
 * one-off. The journal holds both before either is saved, so an interrupted
 * promotion is finished by `ApplyCommands.resume` at boot, and undo reverses
 * both.
 */
import { OccurrenceId, ValidationError } from '../../domain/ids.mjs';
import { isSeriesRepository } from '../ports/ISeriesRepository.mjs';
import { isOccurrenceRepository } from '../ports/IOccurrenceRepository.mjs';
import { isJournal } from '../ports/IJournal.mjs';

export class PromoteOneOff {
  constructor({ series, occurrences, journal, serialization, applyCommands }) {
    if (!isSeriesRepository(series) || !isOccurrenceRepository(occurrences) || !isJournal(journal)
      || typeof serialization?.run !== 'function' || typeof applyCommands?.applyWithin !== 'function') {
      throw new Error('PromoteOneOff dependencies required');
    }
    Object.assign(this, { series, occurrences, journal, serialization, applyCommands });
  }

  /** `{householdId, seriesId, opId, occurrenceId, itemId}` → the op's result (`results[0].itemId` is the series id). */
  execute({ householdId, seriesId, opId, occurrenceId, itemId }) {
    return this.serialization.run({ householdId, seriesId }, async () => {
      if ((await this.journal.find(opId)).length) return this.applyCommands.applyWithin({ householdId, seriesId, opId });
      const id = OccurrenceId.parse(String(occurrenceId), { seriesId });
      const occurrence = await this.occurrences.get({ householdId, occurrenceId: id });
      const oneOff = occurrence.oneOffItems.find((item) => item.id.toString() === String(itemId));
      if (!oneOff) {
        throw new ValidationError('This date has no such item of its own', { code: 'item_not_found', field: 'itemId', value: String(itemId) });
      }
      const series = await this.series.get({ householdId, seriesId });
      const { section, after } = oneOff.placement.toPlain();
      const sectionKnown = series.sections.some((entry) => entry.id === section);
      const anchorKnown = after && after !== 'start' && series.positionOf(after)?.section === section;
      const placement = { section: sectionKnown ? section : null, ...(sectionKnown && (after === 'start' || anchorKnown) ? { after } : {}) };
      const plain = oneOff.toPlain();
      const item = {
        id: series.mintItemId(oneOff.title).toString(),
        title: plain.title,
        ...(plain.label ? { label: plain.label } : {}),
        ...(plain.target ? { target: plain.target } : {}),
        ...(plain.action ? { action: plain.action } : {}),
        ...(plain.itemType ? { itemType: plain.itemType } : {}),
        audience: plain.audience,
        defaults: plain.parameters,
        availability: { span: { from: id.date } },
      };
      return this.applyCommands.applyWithin({
        householdId,
        seriesId,
        opId,
        commands: [
          { aggregate: 'series', type: 'addItem', item, placement },
          { aggregate: id.toString(), type: 'removeItem', itemId: oneOff.id.toString() },
        ],
      });
    });
  }
}
