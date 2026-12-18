import { useState } from 'react';
import { Button } from '../../lib/ui/Button.jsx';

/** Optional enrollment form; its caller keeps the ordinary screen mounted underneath. */
export function StationPairing({ claim: initialClaim = '', pair, onReady, onCancel }) {
  const [claim, setClaim] = useState(initialClaim);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async event => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await pair(claim.trim());
      onReady?.(result);
    } catch (error) {
      setError(error?.code === 'LOCKS_UNAVAILABLE'
        ? 'Pairing is unavailable because this browser does not provide Web Locks. The open screen is still available.'
        : 'Pairing was not completed. The open screen is still available; check the code and try again.');
    } finally {
      setBusy(false);
    }
  };

  return <section aria-labelledby="station-pairing-title">
    <h2 id="station-pairing-title">Pair this screen</h2>
    <form onSubmit={submit}>
      <label htmlFor="station-pairing-claim">One-time pairing code</label>
      <input id="station-pairing-claim" autoComplete="off" value={claim}
        onChange={event => setClaim(event.target.value)} aria-describedby={error ? 'station-pairing-error' : undefined} />
      {error && <p id="station-pairing-error" role="alert">{error}</p>}
      <Button type="submit" busy={busy} disabled={!claim.trim()}>Pair screen</Button>
      <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
    </form>
  </section>;
}

export default StationPairing;
