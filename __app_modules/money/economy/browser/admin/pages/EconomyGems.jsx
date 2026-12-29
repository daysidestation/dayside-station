import { useState } from 'react';
import { Alert, Button, Checkbox, Group, NumberInput, Stack, Text, Title } from '@mantine/core';
import { LoadingState, ErrorState } from '@/lib/ui/states.jsx';
import { gemRegistry, gemSection, scheduleGems } from '../../../portable/gemRegistry.mjs';
import { firstMonday } from '../settings/EarnRulesForm.jsx';
import { economyAdminApi } from '../economyAdminApi.js';
import { formatDay, notifyOk, useLoad } from '../components.jsx';

const measures = {
  rings: 'Weekly ring total', 'ring-improved': 'Gain over the four-week average',
  race: 'Best ride on the featured course', 'glider-score': 'Best completed flight',
  'invaders-score': 'Highest passing score', 'reflex-streak': 'Longest streak',
  'tiles-2048-score': 'Highest score',
};
function Editor({ doc, reload }) {
  const [changes, edit] = useState({});
  const [error, setError] = useState('');
  const [busy, saving] = useState(false);
  const [date] = useState(() => firstMonday(doc.awardsFrom));
  const initialLimit = doc.gemLimits?.filter(x => x.from <= date).at(-1)?.maxPerUser ?? '';
  const [limit, setLimit] = useState(initialLimit);
  const rows = gemRegistry(doc, date);
  const selected = row => changes[row.key] ?? row.enabled;
  const changed = limit !== initialLimit || rows.filter(row => selected(row) !== row.enabled).length;
  async function save() {
    saving(true);
    try {
      if (date !== firstMonday(doc.awardsFrom)) throw Error('The week changed. Reload before saving.');
      const result = await economyAdminApi.earnRules.replace(scheduleGems(doc, date, changes, limit === initialLimit ? undefined : limit === '' ? null : limit));
      if (!result.ok) throw Error(result.message);
      notifyOk('Gem competitions saved');
      reload();
    } catch (e) { setError(e.message); }
    finally { saving(false); }
  }
  return <Stack>
    <Title order={2}>Gem competitions</Title>
    <Text>Each competition awards one whole Gem. Tied winners share it. Silver prizes stay the same.</Text>
    <Group align="end">
      <NumberInput label="Weekly Gem limit per learner" placeholder="Unlimited" min={1}
        allowDecimal={false} allowNegative={false} value={limit} disabled={busy || !doc.awardsFrom}
        onChange={setLimit} />
      <Button variant="subtle" disabled={busy || limit === ''} onClick={() => setLimit('')}>Remove limit</Button>
    </Group>
    <Text size="sm" c="dimmed">A shared win counts once for each holder. After the limit, the next eligible score wins.
      Recorded wins count first. Competitions settling together follow rule order.</Text>
    <Group justify="space-between">
      <Text fw={600}>{rows.filter(selected).length} of {rows.length} enabled for {formatDay(date)}</Text>
      <Group>
        <Button variant="subtle" disabled={busy} onClick={() => edit(Object.fromEntries(rows.filter(r => !r.locked).map(r => [r.key, true])))}>Use defaults</Button>
        <Button variant="default" disabled={!changed || busy} onClick={() => { edit({}); setLimit(initialLimit); setError(''); }}>Undo changes</Button>
        <Button disabled={!doc.awardsFrom || !changed} loading={busy} onClick={save}>Save changes</Button>
      </Group>
    </Group>
    {!doc.awardsFrom && <Alert>Activate weekly awards before scheduling competitions.</Alert>}
    {error && <Alert color="red" role="alert">{error}</Alert>}
    {['Fitness', 'Piano games', 'Sheet music'].map(title =>
      <Stack key={title} gap="sm">
        <Title order={3}>{title}</Title>
        {rows.filter(row => gemSection(row.key) === title).map(row => <Checkbox key={row.key} checked={selected(row)} disabled={row.locked || busy || !doc.awardsFrom}
          label={row.rule?.label || row.template.label}
          description={row.locked ? 'Review scheduled rules or overrides in Earning' : measures[row.key] ||
            (row.key.startsWith('medallions-') ? 'Certifications this week' : 'Highest level won')}
          onChange={e => edit({ ...changes, [row.key]: e.currentTarget.checked })} />)}
      </Stack>)}
  </Stack>;
}
export default function EconomyGems() {
  const { value, error, reload } = useLoad(() => economyAdminApi.earnRules.get());
  if (error) return <ErrorState label="Gem competitions" error={error} onRetry={reload} />;
  if (!value) return <LoadingState label="Gem competitions" />;
  return <Editor key={value.ruleset.revision} doc={value.ruleset} reload={reload} />;
}
