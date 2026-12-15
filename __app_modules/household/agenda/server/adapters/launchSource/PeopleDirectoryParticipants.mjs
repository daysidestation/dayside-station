import { ParticipantRef } from '../../../portable/ParticipantRef.mjs';

/**
 * IParticipantDirectory over the household people directory. Only an active
 * person is displayed; an unknown or archived one is left out, so the launch
 * drops it with a warning instead of seating someone the game would refuse.
 */
export class PeopleDirectoryParticipants {
  constructor({directory}) {
    if (typeof directory?.resolve !== 'function') {
      throw new Error('People directory required');
    }
    this.directory = directory;
  }

  async display({householdId, refs}) {
    const shown = new Map();
    for (const text of refs) {
      const ref = ParticipantRef.parse(text);
      const identity = await this.directory.resolve({householdId, person: {kind: ref.kind, id: ref.id}});
      if (identity && identity.active === true) {
        shown.set(ref.toString(), {name: identity.display?.name, avatar: identity.display?.avatar ?? null});
      }
    }
    return shown;
  }
}
