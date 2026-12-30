import { useState } from 'react';
import { Alert, Anchor, Button, Checkbox, Group, Stack, Text, Title } from '@mantine/core';
import { useNavigate } from 'react-router-dom';
import { DaysideAPI } from '../../../lib/api.mjs';
import GuardedLink from '../shared/GuardedLink.jsx';
import StarterLibrary from './StarterLibrary.jsx';

const topics = { fitness: 'Fitness', piano: 'Piano', school: 'School', books: 'Books', artwork: 'Art',
  movies: 'Movies', tv: 'TV', music: 'Music', 'sheet-music': 'Sheet music' };

export function SetupGuide({ progress, reload, apps }) {
  const navigate = useNavigate();
  const [interests, setInterests] = useState(progress.interests);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const { step, revision } = progress;

  async function save(next, destination) {
    setSaving(true);
    setProblem('');
    try {
      await DaysideAPI('api/v1/admin/setup/onboarding', { revision, answers: { step: next, interests } }, 'POST');
      if (destination) navigate(destination);
      else reload();
    } catch {
      setProblem('Could not save this step. Reload to check the latest settings.');
    } finally { setSaving(false); }
  }

  const active = ['services', 'library', 'review'].includes(step);
  const enabled = apps.filter(app => app.state === 'on').map(app => app.title);
  return <Stack gap="sm">
    {problem && <Alert color="red">{problem}</Alert>}
    {!active && <Group><Button variant="light" disabled={saving} onClick={() => save('services')}>
      {step === 'deferred' ? 'Resume guided setup' : 'Start guided setup'}
    </Button></Group>}
    {step === 'services' && <>
      <Title order={3}>1 of 3 · What would you like to try?</Title>
      <Text>Choose topics where you need content. You can browse everything without choosing any.</Text>
      <Checkbox.Group value={interests} onChange={setInterests}>
        <Group>{Object.entries(topics).map(([id, label]) => <Checkbox key={id} value={id} label={label} />)}</Group>
      </Checkbox.Group>
      <Text>If you already have Plex or another service, connect it now or later. Return to App setup to continue.</Text>
      <Group>
        <Button variant="default" disabled={saving} onClick={() => save('services', '/admin/system/integrations')}>Connect a service</Button>
        <Button disabled={saving} onClick={() => save('library')}>Choose starter content</Button>
      </Group>
    </>}
    {step === 'library' && <>
      <Title order={3}>2 of 3 · Optional downloads</Title>
      <Text>Nothing downloads until you review and install. You can also add packs later in Household → Starter Library.</Text>
      <StarterLibrary interests={interests} />
      <Group>
        <Button variant="default" disabled={saving} onClick={() => save('services')}>Back</Button>
        <Button disabled={saving} onClick={() => save('review')}>Continue without more downloads</Button>
      </Group>
    </>}
    {step === 'review' && <>
      <Title order={3}>3 of 3 · Your station</Title>
      <Text>{enabled.length ? 'Enabled apps include ' + enabled.join(', ') + '.' : 'You can turn on apps below whenever you’re ready.'}</Text>
      <Text>Change settings below or open the launcher now. Review permissions in <Anchor component={GuardedLink} to="/admin/access">Access</Anchor>.</Text>
      <Group>
        <Button variant="default" disabled={saving} onClick={() => save('library')}>Back</Button>
        <Button disabled={saving} onClick={() => save('finished', '/')}>Finish and open launcher</Button>
      </Group>
    </>}
    {active && <Group><Button variant="subtle" disabled={saving} onClick={() => save('deferred', '/')}>Skip for now</Button></Group>}
  </Stack>;
}
