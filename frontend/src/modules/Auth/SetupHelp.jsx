import { Button, Code, Stack, Text } from '@mantine/core';
import useDocumentTitle from '../../hooks/useDocumentTitle.js';
import AuthFrame, { AuthTitle } from './AuthFrame.jsx';

/** Shown when no profile can administer the station, so there is nobody to sign in as. */
export default function SetupHelp({ onRetry }) {
  useDocumentTitle('Setup');
  return (
    <AuthFrame page>
      <Stack gap="md">
        <AuthTitle>This station has no administrator</AuthTitle>
        <Text>
          On the machine that runs it, add <Code>sysadmin</Code> to the <Code>roles</Code> in
          one person&apos;s <Code>profile.yml</Code>, then restart the station.
        </Text>
        <Button onClick={onRetry} fullWidth>Check again</Button>
      </Stack>
    </AuthFrame>
  );
}
