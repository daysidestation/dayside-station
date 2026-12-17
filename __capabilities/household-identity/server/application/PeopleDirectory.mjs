const fail = (code, message, errors) => Object.assign(new Error(message), {code, ...(errors ? {errors} : {})});
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,121}$/;
const display = guest => ({ name: guest.name, avatar: guest.avatar ?? null });
/** A guest's display name as compared for idempotent creates: trimmed, case ignored. */
export const sameGuestName = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const SLUG_MAX = 64;
/** The id the directory mints for a named guest: lowercase, non-alphanumerics to '-', trimmed, at most 64; 'guest' if empty. */
export function guestSlug(name) {
  const slug = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '');
  return slug || 'guest';
}
const guestEntry = guest => ({ person: { kind: 'guest', id: guest.id }, display: display(guest), active: guest.active });
export function validateNamedGuest(guest) {
  if (typeof guest.id !== 'string' || !ID.test(guest.id) || typeof guest.name !== 'string' || !guest.name.trim() || typeof guest.active !== 'boolean') throw fail('invalid_guest','Invalid guest identity',[{field:typeof guest.id !== 'string' || !ID.test(guest.id) ? 'id' : 'name',message:'Invalid value'}]);
  if (guest.avatar != null) {
    const avatar=guest.avatar;
    const field=avatar?.kind === 'user-avatar' ? 'userId' : 'id';
    if (typeof avatar !== 'object' || Array.isArray(avatar) || typeof avatar.kind !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,255}$/.test(avatar.kind) || typeof avatar[field] !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(avatar[field]) || Object.keys(avatar).sort().join(',') !== [field,'kind'].sort().join(',')) throw fail('invalid_guest','Invalid guest avatar',[{field:'avatar',message:'Invalid semantic avatar reference'}]);
  }
}
export class PeopleDirectory {
  constructor({ householdDirectory, guestStore, delegation }) { this.delegation = delegation; this.householdDirectory = householdDirectory; this.guestStore = guestStore; }
  activityParticipant(personId, hostId, activityId, now) {
    const state = this.delegation.snapshot();
    if (!Number.isSafeInteger(state?.revision) || !state.homes.some(home => home.householdId === hostId)) return null;
    if (personId === null) return { revision: state.revision };
    const member = this.delegation.member(state, personId);
    if (!member || (member.householdId !== hostId
        && !this.delegation.participationFor(personId, hostId, 'use', now, activityId))) return null;
    return { revision: state.revision, homeId: member.householdId, memberRevision: member.revision };
  }
  revision({householdId}) { return this.guestStore.read(householdId).revision; }
  list({ householdId, query = '', includeArchived = false }) {
    const users = (this.householdDirectory.userIds?.(householdId) || []).map(id => {
      const profile = this.householdDirectory.profileForHousehold
        ? this.householdDirectory.profileForHousehold(householdId, id)
        : this.householdDirectory.userProfile?.(id);
      // Household-scoped label first ("Dad", "Mom"), as HouseholdUserProjection.resolveDisplayName.
      return { person: { kind: 'user', id }, display: { name: profile?.group_label || profile?.display_name || profile?.name || id, avatar: profile?.avatar ?? { kind: 'user-avatar', userId: id } }, active: true };
    });
    const guests = this.guestStore.read(householdId).guests.filter(g => includeArchived || g.active).map(guestEntry);
    const needle = String(query).trim().toLowerCase();
    return [...users, ...guests].filter(entry => entry.display.name.toLowerCase().includes(needle));
  }
  resolve({ householdId, person }) {
    if (!person || !['user', 'guest'].includes(person.kind)) return null;
    return (this.list({ householdId, includeArchived: true })).find(entry => entry.person.kind === person.kind && entry.person.id === person.id) || null;
  }
  /**
   * Add a named guest. Resolves to the store document plus `id` (the guest's)
   * and `created` (false when nothing was written).
   *
   * Without `input.id` the directory mints the id: the slug of the name, or
   * the first of `slug-2`, `slug-3`, ... not held by another name or an archived
   * guest. An active guest already holding that id under the same name (trimmed,
   * case ignored) is returned as it is, whatever `expectedRevision` says, so a
   * create whose answer was lost can simply be sent again.
   *
   * An explicit `input.id` (older browser bundles still send one) is created
   * exactly as given, and refused if taken.
   */
  async createGuest({ householdId, input, expectedRevision }) {
    const doc = this.guestStore.read(householdId);
    const minted = input?.id === undefined;
    const guest = { id: minted ? 'guest' : input?.id, name: input?.name, avatar: input?.avatar ?? null, active: true };
    validateNamedGuest(guest);
    if (minted) {
      const base = guestSlug(guest.name);
      for (let n = 1; ; n += 1) {
        const id = n === 1 ? base : `${base}-${n}`;
        const holder = doc.guests.find(g => g.id === id);
        if (!holder) { guest.id = id; break; }
        if (holder.active && sameGuestName(holder.name, guest.name)) return { ...doc, id, created: false };
      }
      validateNamedGuest(guest);
    } else if (doc.guests.some(g => g.id === guest.id)) throw fail('revision_conflict','Guest identity already exists');
    const written = await this.guestStore.write(householdId, expectedRevision, [...doc.guests, guest]);
    return { ...written, id: guest.id, created: true };
  }
  async updateGuest({ householdId, id, input, expectedRevision }) {
    const doc = this.guestStore.read(householdId);
    const index = doc.guests.findIndex(g => g.id === id);
    if (index < 0) throw fail('not_found','Unknown guest');
    if (!input || Object.keys(input).some(k => !['name','avatar'].includes(k))) throw fail('invalid_guest','Invalid guest update',[{field:'body',message:'Invalid update'}]);
    const guest = { ...doc.guests[index], ...input };
    validateNamedGuest(guest);
    const guests = [...doc.guests]; guests[index] = guest;
    return this.guestStore.write(householdId, expectedRevision, guests);
  }
  /**
   * Remove an archived guest that nothing names any more. `references` is
   * injected by composition (the apps that name people); without it a purge is
   * refused, since an unchecked purge could orphan a reference.
   */
  async purgeGuest({ householdId, id, expectedRevision, references }) {
    const doc = this.guestStore.read(householdId);
    const guest = doc.guests.find(g => g.id === id);
    if (!guest) throw fail('not_found','Unknown guest');
    if (guest.active) throw fail('not_archived','Archive the guest before purging');
    if (!Number.isInteger(expectedRevision) || expectedRevision !== doc.revision) throw fail('revision_conflict','Named guest revision conflict');
    if (typeof references !== 'function') throw fail('feature_unavailable','Reference check unavailable');
    // The scan and the write below are not one transaction. Two things keep a new
    // reference out of the gap: Agenda refuses any program change (add-person,
    // an undo's restore, any other command) that brings in a guest or gives one a
    // new date unless this directory has that guest as active (person_archived,
    // person_unknown); and Agenda's program store reads synchronously, so no
    // other request's program write runs between the scan finishing and this write.
    const found = await references({ householdId, person: { kind: 'guest', id } });
    if (!Array.isArray(found)) throw fail('feature_unavailable','Reference check unavailable');
    if (found.length) throw Object.assign(fail('referenced','The guest is still named'), { references: found });
    return this.guestStore.write(householdId, expectedRevision, doc.guests.filter(g => g.id !== id));
  }
  async archiveGuest({ householdId, id, expectedRevision }) {
    const doc = this.guestStore.read(householdId);
    if (!doc.guests.some(g => g.id === id)) throw fail('not_found','Unknown guest');
    return this.guestStore.write(householdId, expectedRevision, doc.guests.map(g => g.id === id ? { ...g, active: false } : g));
  }
}
