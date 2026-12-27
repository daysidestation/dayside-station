import { Link } from 'react-router-dom';
import { Alert, Button, Group, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';

export function ListReadError({ error, reading, onRetry, missing, recoveryUrl }) {
  if (!error) return null;
  return (
    <Alert icon={<IconAlertCircle size={16} />} color="red"
      title={error.afterSave ? 'Change saved. Could not refresh the list.' : 'Could not load the list'}>
      <Text>{missing ? 'There is no menu with this name. It may have been deleted or renamed.' : error.error.message}</Text>
      <Group gap="sm">
        {reading ? <Text>Loading list…</Text> : <Button type="button" variant="light" onClick={onRetry}>Retry</Button>}
        {recoveryUrl && <Button component={Link} to={recoveryUrl} variant="subtle">Browse agendas</Button>}
      </Group>
    </Alert>
  );
}
