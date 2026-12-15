// usePeopleDirectory.js — the household's people directory for the planner:
// users and named guests (archived guests too, so a stored person keeps a
// name), and a way to add a named guest.
import { useCallback, useEffect, useRef, useState } from 'react';

/** The directory's name comparison for guests: trimmed, case ignored. */
function sameName(a, b) {
  return String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
}

/** A refusal that means the directory moved on since it was read. */
function isStale(error) {
  return error?.code === 'revision_conflict' || error?.status === 428;
}

/**
 * { people, createGuest(name) }
 * people: [{person: {kind, id}, display: {name, avatar}, active}]
 * createGuest(name) resolves to the new guest's directory entry. The
 * directory mints the id from the name and answers a repeat of the same name
 * with the guest it already made, so the browser holds no id. After any
 * failure it reads the directory again and takes an active guest of that name
 * if the create landed; when the directory had only moved on, it retries once.
 */
export function usePeopleDirectory(client) {
  const [people, setPeople] = useState([]);
  const etag = useRef(null);

  const load = useCallback(async () => {
    const { document, etag: next } = await client.people();
    etag.current = next;
    const entries = document.people || [];
    setPeople(entries);
    return entries;
  }, [client]);

  useEffect(() => {
    if (typeof client.people !== 'function') {
      return;
    }
    load().catch(() => {});
  }, [client, load]);

  /** After a failed create: the directory read again, and the guest if it was made after all. */
  const madeAfterAll = useCallback(async (name) => {
    try {
      const entries = await load();
      return entries.find((entry) => entry.person?.kind === 'guest' && entry.active !== false
        && sameName(entry.display?.name, name)) || null;
    } catch {
      return null;
    }
  }, [load]);

  const createGuest = useCallback(async (name) => {
    // No id: the directory mints it, and a repeat of the name returns the same guest.
    const guest = { name };
    const send = async () => {
      if (!etag.current) {
        await load();
      }
      return client.createGuest(guest, etag.current);
    };
    let result;
    try {
      result = await send();
    } catch (error) {
      const found = await madeAfterAll(name);
      if (found) {
        return found;
      }
      if (!isStale(error)) {
        throw error;
      }
      try {
        result = await send();
      } catch (retryError) {
        const foundLater = await madeAfterAll(name);
        if (foundLater) {
          return foundLater;
        }
        throw retryError;
      }
    }
    etag.current = result.etag || etag.current;
    const entry = result.document;
    const isEntry = (p) => p.person?.kind === 'guest' && p.person.id === entry?.person?.id;
    setPeople((previous) => [...previous.filter((p) => !isEntry(p)), entry]);
    return result.document;
  }, [client, load, madeAfterAll]);

  return { people, createGuest };
}
