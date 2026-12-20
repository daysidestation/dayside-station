import React, { useState, useEffect } from 'react';
import { RoomScreen } from './RoomScreen.jsx';

function Pending({ pairId, until }) {
  const [expired, setExpired] = useState(Date.now() >= until);
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  return expired ? (
    'Approval expired. Disconnect and scan again.'
  ) : (
    <p>
      Approve <strong>{pairId}</strong> on the TV to connect.
    </p>
  );
}

export function PhoneHost({ roomId, client, invite, mediaUrl, registry }) {
  const key = 'lesson-pair-' + roomId;
  const [pair, setPair] = useState(() => JSON.parse(sessionStorage.getItem(key) || 'null'));
  const [host, setHost] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function request() {
    setPending(true);
    try {
      const ticket = { ...(await client.pair(roomId, invite)), until: Date.now() + 120000 };
      sessionStorage.setItem(key, JSON.stringify(ticket));
      setPair(ticket);
      setError('');
    } catch (e) {
      setError(e.status === 403 ? 'Code expired. Please scan again.' : 'Could not connect. Try again.');
    } finally {
      setPending(false);
    }
  }
  async function leave() {
    if (pair) {
      setPending(true);
      try {
        await client.disconnect(roomId, pair.token);
      } catch {
        setError('Still connected. Retry disconnect.');
        return;
      } finally {
        setPending(false);
      }
    }
    setError('');
    sessionStorage.removeItem(key);
    setHost(false);
    setPair(null);
  }
  if (pair && (error || pending))
    return (
      <main className="lr-room lr-phone">
        {pending ? 'Disconnecting…' : <button onClick={leave}>{error}</button>}
      </main>
    );
  if (pair || host)
    return (
      <RoomScreen
        registry={registry}
        phone
        roomId={roomId}
        client={client}
        mediaUrl={mediaUrl}
        token={pair?.token}
        waiting={pair && <Pending {...pair} />}
        onExit={leave}
      />
    );
  return (
    <main className="lr-room lr-phone">
      <h1>Teach from your phone</h1>
      <p>Request presenter controls, then match the code on the TV.</p>
      {invite && (
        <button className="lr-primary" disabled={pending} onClick={request}>
          Request controls
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      <button disabled={pending} onClick={() => setHost(true)}>
        Use signed-in host account
      </button>
    </main>
  );
}
