import { FormShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useState } from 'react';
import { Alert, Button, Checkbox, Group, Select, NumberInput, Stack, Text, Title } from '@mantine/core';
import { LoadingState, ErrorState } from '@/lib/ui/states.jsx';
import { gemRegistry, gemSection, scheduleGems, selectContests } from '../../../portable/gemRegistry.mjs';
import { gemPrizes, defaultDraw, validDraw } from '../../../portable/gemPrizes.mjs';
import { useExposure, SettlementPreview } from '../settings/WeeklyExposure.jsx';
import { firstMonday } from '../settings/EarnRulesForm.jsx';
import { economyAdminApi } from '../economyAdminApi.js';
import { formatDay, notifyOk, useLoad } from '../components.jsx';

const measures = {
  rings: 'Weekly ring total', 'ring-improved': 'Biggest percentage gain over last week',
  race: 'Best ride on the featured course', 'glider-score': 'Best completed flight',
  'invaders-score': 'Highest passing score', 'reflex-streak': 'Longest streak',
  'tiles-2048-score': 'Highest score', 'tetris-score': 'Highest score in a finished game',
};
function Editor({ doc, nextMonday, reload }) {
  const [changes, edit] = useState({});
  const [error, setError] = useState('');
  const [busy, saving] = useState(false);
  const date = nextMonday ?? firstMonday(doc.awardsFrom);
  const initial = doc.gemLimits?.filter(x => x.from <= date).at(-1);
  const initialLimit = initial?.maxPerUser ?? '';
  const [limit, setLimit] = useState(initialLimit);
  const [cooldown, setCooldown] = useState(Boolean(initial?.cooldownWeeks));
  const [weeks, setWeeks] = useState(initial?.cooldownWeeks || 1);
  const [requireTwo, setRequireTwo] = useState(Boolean(initial?.requireTwo));
  const originalDraw = initial?.draw ?? defaultDraw;
  const [draw, setDraw] = useState(originalDraw);
  const [editingDraw, setEditingDraw] = useState(false);
  const [stone, setStone] = useState('Diamond');
  const policyChanged = JSON.stringify(draw) !== JSON.stringify(originalDraw) || limit !== initialLimit || (cooldown ? weeks : 0) !== (initial?.cooldownWeeks ?? 0)
    || requireTwo !== Boolean(initial?.requireTwo);
  function undo() {
    edit({});
    setDraw(originalDraw);
    setLimit(initialLimit);
    setCooldown(Boolean(initial?.cooldownWeeks));
    setWeeks(initial?.cooldownWeeks || 1);
    setRequireTwo(Boolean(initial?.requireTwo));
    setError('');
  }
  const rows = gemRegistry(doc, date);
  const selected = row => changes[row.key] ?? row.enabled;
  const contestKey = row => row.key === 'rings' ? 'ring-contest' : 'activity-contest:' + row.key;
  const estimate = doc.weeklyGoldFrom && date >= doc.weeklyGoldFrom
    && validDraw(draw) ? gemPrizes(date, selectContests(date, rows.filter(selected).map(contestKey), draw), draw) : null;
  const changed = policyChanged || rows.filter(row => selected(row) !== row.enabled).length;
  const policy = policyChanged ? {
    draw, maxPerUser: limit === '' ? null : limit, cooldownWeeks: cooldown ? weeks : 0, requireTwo,
  } : null;
  const active = doc.awardsFrom && date >= doc.awardsFrom;
  const draft = active ? { ...scheduleGems(doc, date, changes, policy), effectiveFrom: nextMonday } : null;
  const exposure = useExposure(draft);
  const prizes = exposure.contests
    ? new Map(exposure.contests.filter(row => row.prize).map(row => [row.id, row.prize]))
    : estimate;
  async function save() {
    saving(true);
    try {
      const result = await economyAdminApi.earnRules.replace(draft);
      if (!result.ok) throw Error(result.message);
      notifyOk('Gem competitions saved');
      reload();
    } catch (e) { setError(e.message); }
    finally { saving(false); }
  }
  return <Stack>
    <Title order={2}>Gem competitions</Title>
    <Text>Each competition awards one whole Gem. Tied winners share it. Silver prizes stay the same.</Text>
    {prizes?.size > 0 && <Text size="sm">The weekly draw changes with the selected competitions. Each Pearl pays {draw.pearlGold} Gold at close. Joint winners divide one prize.</Text>}
    <Group align="end">
      <NumberInput label="Weekly Gem limit per learner" placeholder="Unlimited" min={1}
        allowDecimal={false} allowNegative={false} value={limit} disabled={busy || !doc.awardsFrom}
        onChange={setLimit} />
      <Button variant="subtle" disabled={busy || limit === ''} onClick={() => setLimit('')}>Remove limit</Button>
    </Group>
    <Text size="sm" c="dimmed">A shared win counts once for each holder. After the limit, the next eligible score wins.
      Recorded wins count first. Competitions settling together follow draw order.</Text>
    <Group align="center">
      <Checkbox label="Cooldown after winning the same Gem" checked={cooldown}
        disabled={busy || !doc.awardsFrom} onChange={e => setCooldown(e.currentTarget.checked)}
        description="Last week's winners, including joint holders, sit out this Gem for the selected number of weeks." />
      {cooldown && <NumberInput label="Weeks" w={94} value={weeks} min={1} max={4} allowDecimal={false}
        disabled={busy} onChange={setWeeks} />}
    </Group>
    <Checkbox label="Require two eligible competitors" checked={requireTwo} disabled={busy || !doc.awardsFrom}
      onChange={e => setRequireTwo(e.currentTarget.checked)} description="A solo score leaves the Gem unclaimed." />
    <details onToggle={event => setEditingDraw(event.currentTarget.open)}>
      <summary>Gold values and weekly draw</summary>
      {editingDraw && <Stack mt="sm">
        <NumberInput label="Active contest count" placeholder="All eligible contests" min={0}
          allowDecimal={false} value={draw.slots ?? ''} onChange={v => setDraw({ ...draw, slots: v === '' ? undefined : v })} />
        <Text size="sm">Activity weights select contests before stones are drawn. Zero excludes an activity. Guaranteed contests take the first slots.</Text>
        {rows.filter(selected).map(row => {
          const id = contestKey(row);
          const guaranteed = draw.guaranteed ?? [];
          return <Group key={id}>
            <NumberInput label={row.template.label + ' activity weight'} min={0} allowDecimal={false}
              value={draw.activityWeights?.[id] ?? 1} onChange={v => setDraw({ ...draw,
                activityWeights: { ...draw.activityWeights, [id]: v } })} />
            <Checkbox label={'Guarantee ' + row.template.label} checked={guaranteed.includes(id)}
              onChange={e => setDraw({ ...draw, guaranteed: e.currentTarget.checked
                ? [...guaranteed, id] : guaranteed.filter(key => key !== id) })} />
          </Group>;
        })}
        <Title order={4}>Stone values and weights</Title>
        <Group>
          {Object.entries(draw.gold).map(([name, value]) => <NumberInput key={name} w={110} label={name}
            min={1} allowDecimal={false} value={value} onChange={v => setDraw({ ...draw, gold: { ...draw.gold, [name]: v } })} />)}
          <NumberInput w={110} label="Pearl" min={1} allowDecimal={false} value={draw.pearlGold}
            onChange={pearlGold => setDraw({ ...draw, pearlGold })} />
        </Group>
        <Checkbox label="Rotate prizes every Monday" checked={draw.rotate}
          onChange={e => setDraw({ ...draw, rotate: e.currentTarget.checked })} />
        <Text size="sm">Diamond is drawn first. Remaining prizes follow this repeating order.</Text>
        <Group gap="xs">
          {draw.cycle.map((name, i) => <Select key={i} aria-label={'Prize ' + (i + 2)} w={135} value={name}
            data={Object.keys(draw.gold).filter(n => n !== 'Diamond')} allowDeselect={false}
            onChange={v => setDraw({ ...draw, cycle: draw.cycle.map((n, j) => i === j ? v : n) })} />)}
          <Button variant="subtle" onClick={() => setDraw({ ...draw, cycle: [...draw.cycle, 'Amber'] })}>Add prize</Button>
          <Button variant="subtle" disabled={draw.cycle.length === 1} onClick={() => setDraw({ ...draw, cycle: draw.cycle.slice(0, -1) })}>Remove last</Button>
        </Group>
        <Select label="Edit contest weights for" data={Object.keys(draw.gold)} value={stone} allowDeselect={false} onChange={setStone} />
        <Text size="sm">Weight 3 gives a contest three times the chance of weight 1 when this color is drawn. Each contest can receive one prize.</Text>
        <Group>
          {rows.filter(selected).map(row => {
            const id = contestKey(row);
            const weights = draw.weights[id] ?? {};
            return <NumberInput key={id} label={row.template.label + ' weight'} value={weights[stone] ?? 1}
              min={1} allowDecimal={false} onChange={v => setDraw({ ...draw,
                weights: { ...draw.weights, [id]: { ...weights, [stone]: v } } })} />;
          })}
        </Group>
        <Button variant="subtle" onClick={() => setDraw(defaultDraw)}>Reset draw defaults</Button>
      </Stack>}
    </details>
    {!validDraw(draw) && <Alert color="red">Check weights, values and guaranteed contest count.</Alert>}
    {exposure.panel}
    <Group justify="space-between">
      <Text fw={600}>{rows.filter(selected).length} of {rows.length} enabled for {formatDay(date)}</Text>
      <Group>
        <Button variant="subtle" disabled={busy} onClick={() => edit(Object.fromEntries(rows.filter(r => !r.locked).map(r => [r.key, true])))}>Use defaults</Button>
        <Button variant="default" disabled={!changed || busy} onClick={undo}>Undo changes</Button>
        <Button disabled={!active || !exposure.ready || !changed || !validDraw(draw) || (cooldown && !weeks)} loading={busy} onClick={save}>Save changes</Button>
      </Group>
    </Group>
    {!active && <Alert>Activate weekly awards before scheduling competitions.</Alert>}
    {nextMonday && <SettlementPreview />}
    {error && <Alert color="red" role="alert">{error}</Alert>}
    {['Fitness', 'Piano games', 'Sheet music'].map(title =>
      <Stack key={title} gap="sm">
        <Title order={3}>{title}</Title>
        {rows.filter(row => gemSection(row.key) === title).map(row => <Checkbox key={row.key} checked={selected(row)} disabled={row.locked || busy || !doc.awardsFrom}
          label={<Group gap="xs"><span>{row.rule?.label || row.template.label}</span>
            {prizes?.has(contestKey(row)) && <Text component="span" size="sm">
              {prizes.get(contestKey(row)).name} · {prizes.get(contestKey(row)).gold} Gold
            </Text>}</Group>}
          description={row.locked ? 'Review scheduled rules or overrides in Earning' : measures[row.key] ||
            (row.key.startsWith('medallions-') ? 'Certifications this week' : 'Highest level won')}
          onChange={e => {
            if (!e.currentTarget.checked && draw.guaranteed?.includes(contestKey(row))) {
              setDraw({ ...draw, guaranteed: draw.guaranteed.filter(id => id !== contestKey(row)) });
            }
            edit({ ...changes, [row.key]: e.currentTarget.checked });
          }} />)}
      </Stack>)}
  </Stack>;
}
export default function EconomyGems() {
  const { value, error, reload } = useLoad(() => economyAdminApi.earnRules.get());
  if (error) return <ErrorState label="Gem competitions" error={error} onRetry={reload} />;
  if (!value) return <LoadingState componentId="EconomyGems" regionId="form" placeholder={EconomyGemsFormShape} label="Gem competitions" />;
  return <Editor key={value.ruleset.revision + "/" + value.nextMonday} doc={value.ruleset} nextMonday={value.nextMonday} reload={reload} />;
}

function EconomyGemsFormShape() {
  return <FormShape count={4} />;
}
