/**
 * Chores: the jobs a child marks done in the Bank, and what each pays. The
 * coins move when a grown-up approves on the Waiting page.
 */
import { Stack, Text } from '@mantine/core';
import { economyAdminApi } from '../economyAdminApi.js';
import { rosterKids, useLoad } from '../components.jsx';
import { BoolF, ListRows, MultiF, NumF, Row, Section, TextF, binder } from './fields.jsx';
import { DAYS } from './areas.js';

const NEW = { id: 'new-chore', coins: 1, approval: true };

export default function ChoresForm({ value, onChange }) {
  const { value: overview } = useLoad(() => economyAdminApi.overview());
  const people = rosterKids(overview || {}).map((k) => ({ value: k.person, label: k.name || k.person }));
  return (
    <Section title="Chores">
      <Text size="xs" c="dimmed">Each person listed does the job and is paid for it, once a day. Without a grown-up&rsquo;s yes, a child&rsquo;s own word pays.</Text>
      <ListRows addLabel="Add chore" newItem={NEW} {...binder(value, onChange)('chores')}>
        {(chore, setChore, path) => {
          const b = binder(chore || {}, setChore, path);
          return (
            <Stack gap="xs" data-chore={chore?.id}>
              <Row>
                <TextF label="Title" placeholder="Set the table" {...b('title')} />
                <TextF label="Id" {...b('id')} />
              </Row>
              <Row>
                <MultiF label="Who" data={people} {...b('who')} />
                <MultiF label="Days" data={DAYS} placeholder={chore?.days?.length ? undefined : 'Every day'} {...b('days')} />
              </Row>
              <Row>
                <NumF label="Silver coins" min={1} allowDecimal={false} {...b('coins')} />
                <BoolF label="A grown-up approves" placeholder="Yes" {...b('approval')} />
              </Row>
            </Stack>
          );
        }}
      </ListRows>
    </Section>
  );
}
