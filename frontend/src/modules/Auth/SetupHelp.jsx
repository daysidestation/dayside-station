import { Button, Code, Paper, Stack, Text, Title } from '@mantine/core';
import useDocumentTitle from '../../hooks/useDocumentTitle.js';
import './Auth.scss';

/** Shown when no profile can administer the station, so there is nobody to sign in as. */
export default function SetupHelp({ onRetry }) {
  useDocumentTitle('Setup');
  return (
    <div className="auth-container">
      <Paper className="auth-card" p="xl" radius="md">
        <Stack gap="md">
          <Title order={3}>This station has no administrator</Title>
          <Text size="sm">
            On the machine that runs it, add <Code>sysadmin</Code> to the <Code>roles</Code> in
            one person&apos;s <Code>profile.yml</Code>, then restart the station.
          </Text>
          <Button onClick={onRetry} fullWidth>Check Again</Button>
        </Stack>
      </Paper>
    </div>
  );
}
