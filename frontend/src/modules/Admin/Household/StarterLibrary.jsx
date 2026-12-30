import React, { useState } from 'react';
import { Alert, Badge, Button, Checkbox, Group, List, Stack, Text, Title } from '@mantine/core';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { StarterCredits } from '../../../../../__capabilities/starter-library/browser/public.mjs';

const PATH = 'api/v1/admin/starter-library/packs';
const words = id => { const text = id.replaceAll('-', ' '); return text[0].toUpperCase() + text.slice(1); };
const size = bytes => bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB`
  : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
const REASONS = {
  insufficient_space: 'there is not enough free space',
  download_unavailable: 'the download could not be reached',
  download_interrupted: 'the download stopped part way',
  hash_mismatch: 'the download did not match the signed pack',
  length_mismatch: 'the download did not match the signed pack',
  install_busy: 'another install is running',
  artifact_source_unconfigured: 'this station has no download source',
};
const reasonText = reason => REASONS[reason] ?? reason.replaceAll('_', ' ');

export default function StarterLibrary({ interests = [] }) {
  const { data, loading, error, reload } = useApiResource(PATH, { dedupe: false, label: 'starter-library' });
  const [selected, setSelected] = useState([]);
  const [review, setReview] = useState(null);
  const [results, setResults] = useState([]);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);

  if (loading && !data) return <Text>Loading packs…</Text>;
  if (error?.status === 404) return <Stack><Title order={2}>Starter Library</Title><Text>No Starter Library is set up on this station.</Text><Text c="dimmed">Packs come from a signed release, and this station's settings do not name one.</Text></Stack>;
  if (error || !data?.packs) return <Text>The Starter Library is unavailable.</Text>;

  const run = async action => {
    setBusy(true);
    setProblem(null);
    try { await action(); }
    catch (failure) {
      const { message, error: text, reason } = failure.body ?? {};
      setReview(null);
      setProblem(message ?? text ?? (reason ? `This did not work: ${reasonText(reason)}.` : 'This did not work. Try again.'));
    } finally { setBusy(false); }
  };
  const choose = (id, on) => {
    setReview(null);
    setSelected(on ? [...selected, id] : selected.filter(other => other !== id));
  };
  const preview = () => run(async () => {
    setResults([]);
    setReview(await DaysideAPI(`${PATH}/preview`, { ids: selected }, 'POST'));
  });
  const install = () => run(async () => {
    const outcome = await DaysideAPI(`${PATH}/install`, { ids: selected, reviewId: review.reviewId }, 'POST');
    setResults(outcome.results);
    setSelected(outcome.results.filter(item => item.status === 'failed').map(item => item.packId));
    setReview(null);
    reload();
  });
  const turnOff = id => run(async () => {
    setResults([]);
    await DaysideAPI(`${PATH}/${id}/disable`, {}, 'POST');
    reload();
  });

  return (
    <Stack gap="lg" maw={760}>
      <div>
        <Title order={2}>Starter Library</Title>
        <Text c="dimmed">Free films, music, books and lessons that keep working without the internet.</Text>
      </div>
      {!data.packs.length && <Text>There are no packs to install.</Text>}
      <Stack gap="xs">
        {data.packs.map(pack => (
          <Group key={pack.packId} justify="space-between" wrap="nowrap">
            <Checkbox label={words(pack.packId)} description={`${interests.includes(pack.category) ? "Matches your interests · " : ""}${words(pack.category)} · ${size(pack.bytes)}`}
              checked={pack.installed || selected.includes(pack.packId)} disabled={busy || pack.installed}
              onChange={event => choose(pack.packId, event.currentTarget.checked)} />
            {pack.installed && <Group gap="xs" wrap="nowrap">
              <Badge variant="light" color="green">Installed</Badge>
              <Button size="compact-sm" variant="subtle" color="gray" disabled={busy}
                aria-label={`Turn off ${words(pack.packId)}`} onClick={() => turnOff(pack.packId)}>Turn off</Button>
            </Group>}
          </Group>
        ))}
      </Stack>
      {problem && <Alert color="red" role="alert">{problem}</Alert>}
      {results.length > 0 && <List role="status">
        {results.map(item => <List.Item key={item.packId}>
          {words(item.packId)}: {item.reason ? `not installed, ${reasonText(item.reason)}` : 'installed'}
        </List.Item>)}
      </List>}
      {data.packs.length > 0 && !review && <Group>
        <Button onClick={preview} loading={busy} disabled={!selected.length}>Review {selected.length || ''} selected</Button>
      </Group>}
      {review && <Stack gap="sm" component="section" aria-label="Review before installing">
        <Title order={4}>Before you install</Title>
        <Text>{review.packs.map(pack => words(pack.packId)).join(', ')}{review.requires.length > 0
          && `, with ${review.requires.map(pack => words(pack.packId)).join(', ')} which ${review.requires.length === 1 ? 'is' : 'are'} also needed`}.
          {' '}{review.downloadBytes ? `Download: ${size(review.downloadBytes)}.` : 'Nothing to download.'}</Text>
        {!review.canInstall && <Alert color="yellow">There is not enough free space. Free some up, then review again.</Alert>}
        {review.credits.length > 0 && <details>
          <summary>Licenses and credits</summary>
          <StarterCredits records={review.credits} />
        </details>}
        <Group>
          <Button onClick={install} loading={busy} disabled={!review.canInstall}>Install</Button>
          <Button variant="subtle" onClick={() => setReview(null)} disabled={busy}>Cancel</Button>
        </Group>
      </Stack>}
    </Stack>
  );
}
