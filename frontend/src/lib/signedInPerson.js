import { useEffect, useState, useSyncExternalStore } from 'react';
import { getUser, subscribeToken } from './auth.js';

/** The name the house uses for this person, or their id when the household list does not have one. */
function useHouseName(id) {
  const [known, setKnown] = useState({ id: null, name: null });
  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    const say = name => { if (alive) setKnown({ id, name }); };
    fetch('/api/v1/household/roster')
      .then(response => (response.ok ? response.json() : null))
      .then(body => {
        const person = body?.users?.find(user => user.id === id);
        say(person?.group_label || person?.name || id);
      })
      .catch(() => say(id));
    return () => { alive = false; };
  }, [id]);
  return known.id === id ? known.name : null;
}

/** The person signed in here as `{ id, name }`, or null. `name` is null until the house has said it. */
export function useSignedInPerson() {
  const id = useSyncExternalStore(subscribeToken, () => getUser()?.sub ?? null);
  const name = useHouseName(id);
  return id ? { id, name } : null;
}
