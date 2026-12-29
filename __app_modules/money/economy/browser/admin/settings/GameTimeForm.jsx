/**
 * Game time: how metered play burns and warns (`metered`), what happens with
 * two or more players (`multiplayer`), the arcade's product and unpaid play
 * (`arcade`), and the defaults every entitlement starts from (`entitlement`).
 */
import { Stack, Text, Group, NumberInput } from '@mantine/core';
import { economyAdminApi } from '../economyAdminApi.js';
import { useLoad, rosterKids } from '../components.jsx';
import {
  BoolF, ExpiresF, ListRows, MsF, NumF, Row, Section, SelF, TextF, binder,
} from './fields.jsx';
import { BILLING, ON_EXHAUSTED } from './areas.js';

export default function GameTimeForm({ value, onChange, ctx }) {
  const b = binder(value, onChange);
  const { value: overview, error, loading } = useLoad(() => economyAdminApi.overview());
  const rates = value.metered?.silver_per_15_minutes ?? {};
  function changePrice(person, rate) {
    const next = { ...rates };
    if (rate === '') delete next[person];
    else next[person] = rate;
    onChange({ ...value, metered: { ...value.metered, silver_per_15_minutes: next } });
  }
  const coop = value.multiplayer?.coop_rate;
  return (
    <Stack gap="md">
      <Section title="Silver per 15 minutes">
        <Text size="sm">Leave a price blank to use household pricing. A personal price replaces Silver discounts and surcharges. Gold prices stay the same.</Text>
        <Text size="sm">The 90–120 minutes per week target is a planning guide. Actual play depends on earnings and limits. For example, at 10 Silver per 15 minutes, 60 Silver buys 90 minutes and 80 buys 120.</Text>
        {loading && <Text>Loading learners…</Text>}
        {error && <Text role="alert">Could not load learners. Reopen Game time to try again.</Text>}
        {rosterKids(overview).map(({ person, name, weeklySilver }) => {
          const price = rates[person];
          const estimate = Number.isFinite(weeklySilver) && price > 0 ? Math.round(weeklySilver * 15 / price) : null;
          return <Group key={person} align="end">
            <NumberInput label={name || person} value={price ?? ''} min={1} w={150} placeholder="Household"
              allowDecimal={false} allowNegative={false} onChange={rate => changePrice(person, rate)} />
            {Number.isFinite(weeklySilver) && <Text size="sm">{weeklySilver} Silver per week{estimate != null && ' · about ' + estimate + ' minutes'}</Text>}
          </Group>;
        })}
        <Text size="xs" c="dimmed">Average over four completed school weeks. Estimates precede package rounding and play limits.</Text>
      </Section>
      <Section title="Metered play">
        <ListRows label="Warnings" compact addLabel="Add warning" newItem={{ remaining_ms: 120000, say: '' }} {...b('metered.warnings')}>
          {(w, setW, path) => {
            const wb = binder(w || {}, setW, path);
            return (
              <Row>
                <MsF label="With time left" unit="min" {...wb('remaining_ms')} />
                <TextF label="Spoken" {...wb('say')} />
              </Row>
            );
          }}
        </ListRows>
        <Row>
          <MsF label="Settle step" unit="s" {...b('metered.settle_step_ms')} />
          <MsF label="Blind grace" unit="s" {...b('metered.blind_grace_ms')} />
        </Row>
        <Row>
          <BoolF label="Keep the game open when a stop fails" {...b('metered.stop_failure.keep_open')} />
          <SelF label="Overrun billing" data={['bill-observed']} {...b('metered.stop_failure.overrun_policy')} />
        </Row>
      </Section>

      <Section title="Multiplayer">
        <Row>
          <SelF label="Billing" data={BILLING} {...b('multiplayer.billing')} />
          <SelF label="When one runs out" data={ON_EXHAUSTED} {...b('multiplayer.on_exhausted')} />
        </Row>
        <Row>
          <NumF label="Co-op factor" min={0} max={1} step={0.05} decimalScale={3} {...b('multiplayer.coop_rate.factor')} />
          <NumF label="Co-op from (players)" min={2} allowDecimal={false} {...b('multiplayer.coop_rate.min_players')}
            disabled={coop == null} />
        </Row>
      </Section>

      <Section title="Arcade">
        <Row>
          <SelF label="Product" data={Object.keys(ctx.products || {})} {...b('arcade.product')} />
          <SelF label="Unpaid play" data={[{ value: 'stop', label: 'Stop the game' }, { value: 'allow', label: 'Allow' }]} {...b('arcade.unpaid')} />
        </Row>
      </Section>

      <Section title="Entitlement defaults">
        <Row>
          <ExpiresF label="Expires" {...b('entitlement.expires')} />
          <BoolF label="Refund unused" {...b('entitlement.refund_unused')} />
          <BoolF label="One open game per person" {...b('entitlement.one_open_grant_per_person')} />
        </Row>
      </Section>
    </Stack>
  );
}
