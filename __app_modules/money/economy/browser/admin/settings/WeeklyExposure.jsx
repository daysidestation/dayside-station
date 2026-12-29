import { useState } from 'react';
import { Alert, Button, Stack, Text } from '@mantine/core';
import { economyAdminApi } from '../economyAdminApi.js';
import { formatAmount } from '../components.jsx';

// Bind the response to the exact document sent, even if the editor changes
// while the request is in flight.
export function useExposure(doc) {
  const [response, setResponse] = useState(null);
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(doc);
  const result = response && response.key === key ? response.result : null;
  async function preview() {
    setBusy(true);
    try {
      setResponse({ key, result: await economyAdminApi.earnRules.preview(doc) });
    } finally { setBusy(false); }
  }
  const value = result?.value;
  const panel = doc?.effectiveFrom && <Stack gap="xs">
    <Text>Changes take effect on {doc.effectiveFrom}. This week stays unchanged.</Text>
    <Button variant="default" loading={busy} onClick={preview}>Preview exposure</Button>
    {result && !result.ok && <Alert color="red">{result.message}</Alert>}
    {value && <Text>{value.contests.length} contests · Up to {value.exposure.gemGold} Gold in Gems and {value.exposure.pearlGold} Gold in Pearls across the roster.</Text>}
  </Stack>;
  return { panel, contests: value?.contests, ready: !doc?.effectiveFrom || Boolean(result?.ok) };
}

export function SettlementPreview() {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  async function preview() {
    setBusy(true);
    try { setResult(await economyAdminApi.earnRules.settlement()); }
    finally { setBusy(false); }
  }
  return <Stack gap="xs">
    <Button variant="default" loading={busy} onClick={preview}>Preview this week’s settlement</Button>
    {result && !result.ok && <Alert color="red">{result.message}</Alert>}
    {result?.ok && <>
      <Text>Week of {result.value.week} · Revision {result.value.revision} · Current balances and earned awards</Text>
      {!result.value.postings.length && <Text>No postings yet.</Text>}
      {result.value.postings.map(row => <Text size="sm" key={row.ref + '/' + row.beneficiary}>
        {row.beneficiary} · {row.source} · {formatAmount('gold', row.creditMicros / 1e6)} Gold
      </Text>)}
    </>}
  </Stack>;
}
