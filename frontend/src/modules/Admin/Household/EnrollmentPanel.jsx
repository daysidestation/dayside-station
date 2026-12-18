import React, { useState } from 'react';
import { Button } from '@mantine/core';

export function EnrollmentPanel({ rows, submit, reload }) {
  const [credential, setCredential] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function change(operation, row) {
    setBusy(true);
    setMessage('');
    setCredential(null);
    try {
      const body = { credentialId: row.credentialId };
      if (operation !== 'issue') body.expectedVersion = row.version;
      const result = await submit(operation, body);
      if (result.credential) setCredential(result.credential);
      else reload();
    } catch (error) {
      setMessage('Could not update enrollment.');
      if (error.status === 409) reload();
    } finally {
      setBusy(false);
    }
  }

  if (!rows.length) return null;
  return <section aria-label="Enrollments">
    <h3>Station and service enrollments</h3>
    {rows.map(row => <div key={row.credentialId}>
      {row.id} · {row.kind} · {row.revoked ? 'Revoked' : row.version === null ? 'Unissued' : 'Version ' + row.version}
      {(row.revoked ? [] : row.version === null ? ['Issue'] : ['Rotate', 'Revoke']).map(label =>
        <Button key={label} disabled={busy || !!credential} onClick={() => change(label.toLowerCase(), row)}>
          {label} {row.id}
        </Button>)}
    </div>)}
    {message && <p role="status">{message}</p>}
    {credential && <div role="dialog" aria-label="One-time credential">
      <p>Copy this credential before closing.</p><code>{credential}</code>
      <Button onClick={() => { setCredential(null); reload(); }}>Close</Button>
    </div>}
  </section>;
}
