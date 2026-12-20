import {ItemId} from '../../domain/value-objects/ItemId.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';

export function createDatedSubstitution({ codec, householdId, applyCommands }) {
  // A substitute is a one-date selection. ApplyCommands owns closed-date
  // refusal, serialisation against close and replay of an acknowledged op.
  return async ({ source, opId, viewer, value }) => {
    const decoded = codec.decode(source.ref);
    if (
      source.provider !== 'agenda' ||
      decoded.householdId !== householdId ||
      viewer?.role !== 'host' ||
      viewer.householdId !== householdId ||
      !viewer.participant_id
    )
      throw Error('Invalid assignment');
    const { seriesId } = OccurrenceId.parse(decoded.occurrenceId);
    return applyCommands.execute({
      householdId,
      seriesId,
      opId,
      meta: { actor: viewer.participant_id },
      commands: [
        {
          aggregate: decoded.occurrenceId,
          type: 'changeItem',
          itemId: decoded.itemId,
          change:ItemId.parse(decoded.itemId).scope==='occurrence'?{target:value}:{ selection: { mode: 'once', value } },
        },
      ],
    });
  };
}
