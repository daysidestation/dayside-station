import { useEffect, useRef, useState } from 'react';

const commandId = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join('');
const picker = new Set(['claim', 'release', 'guest']);

export function useRoom(client, id, token) {
  const [view, setView] = useState();
  const [notice, setNotice] = useState('');
  const [blocked, setBlocked] = useState(false);
  const send = useRef();
  useEffect(() => {
    let localStart = 0,
      localKind;
    let alive = true,
      current,
      queue = Promise.resolve(),
      reading = false,
      writing = false;
    function accept(next, local = false) {
      if (!alive || next.revision < current?.revision) return;
      if (!current || (!local && next.revision > current.revision)) localStart = next.revision;
      current = next;
      setView(next);
      setBlocked(false);
    }
    async function refresh() {
      if (reading || writing || current?.ended) return;
      reading = true;
      try {
        accept(await client.read(id, token));
      } catch (e) {
        if (alive) setBlocked(e.status === 403 ? 'denied' : e.status === 404 ? 'gone' : 'offline');
      } finally {
        reading = false;
      }
    }
    send.current = (input, snapshot) => {
      const kind = picker.has(input.type) ? 'picker' : input.type === 'vote' ? 'vote' : null;
      if (!snapshot || snapshot.ended) return;
      const command = { ...input, revision: snapshot.revision, commandId: commandId() };
      queue = queue.then(async () => {
        if (!alive || current.ended) return;
        // Advance only over acknowledged local commands of the same kind.
        // Remote changes and presenter operations keep strict revision checks.
        if (
          kind &&
          kind === localKind &&
          snapshot.revision >= localStart &&
          current.index === snapshot.index &&
          current.poll?.id === snapshot.poll?.id
        )
          command.revision = current.revision;
        writing = true;
        setNotice('');
        try {
          let next;
          try {
            next = await client.command(id, command, token);
          } catch (e) {
            if (!alive || (e.status && e.status < 500)) throw e;
            next = await client.command(id, command, token);
          }
          if (kind !== localKind) localStart = command.revision;
          localKind = kind;
          if (next.revision !== command.revision + 1) localStart = next.revision;
          accept(next, true);
          if (alive) return next;
        } catch (e) {
          if (!alive) return;
          setNotice(
            e.status === 403
              ? 'Only an authorized controller can do that.'
              : e.status === 409
                ? 'Room changed or choice unavailable. Check and try again.'
                : 'Could not confirm. Check the room before trying again.',
          );
          writing = false;
          await refresh();
        } finally {
          writing = false;
        }
      });
      return queue;
    };
    refresh();
    const timer = setInterval(refresh, 1500);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [client, id, token]);
  return {
    view,
    blocked,
    notice,
    send: (input) => {
      if (!blocked) return send.current?.(input, view);
    },
  };
}
