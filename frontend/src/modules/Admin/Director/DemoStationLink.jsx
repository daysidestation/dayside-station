import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React from 'react';
import { Alert, Button, Paper, Stack, Text } from '@mantine/core';
import { IconExternalLink } from '@tabler/icons-react';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { ErrorState, LoadingState } from '../../../lib/ui/states.jsx';
import './Director.scss';

/** The demo's own Director. Only a secure address: whoever follows it signs in there. */
function directorAt(url) {
  try {
    const { protocol, origin } = new URL(url);
    return protocol === 'https:' ? `${origin}/admin/director` : null;
  } catch { return null; }
}

/** A real household does not direct its demo. It only knows where the demo is. */
export function DemoStationLink({ missing }) {
  const { data, loading, error, reload } = useApiResource('api/v1/admin/apps/demo-station/config', { dedupe: false, label: 'demo-station' });
  if (error?.status === 404) return missing;
  if (error) return <ErrorState label="The demo's address" error={error} onRetry={reload} />;
  if (loading || !data) return <LoadingState componentId="DemoStationLink" regionId="list"
    placeholder={DemoStationLinkListShape} label="the demo's address" />;
  const address = directorAt(data.parsed?.url);
  return (
    <Stack gap="lg" className="director">
      <div className="ds-page-header"><h1 className="ds-page-title">Director</h1></div>
      {address ? (
        <Paper withBorder className="director-now">
          <div className="director-now__text">
            <h2>Direct the demo</h2>
            <Text size="sm">The scenes are on the demo station, which has its own household and its own sign-in. Nothing you do there changes this one.</Text>
            <div className="director-now__open">
              <Button component="a" href={address} target="_blank" rel="noopener noreferrer" size="md"
                rightSection={<IconExternalLink size={16} aria-hidden="true" />}>Open the demo&apos;s Director</Button>
              <Text size="sm" c="dimmed"><code>{address}</code></Text>
            </div>
          </div>
        </Paper>
      ) : (
        <Alert color="yellow" title="The demo's address cannot be used">
          <code>{data.configPath}</code> needs <code>url</code>, an address that begins with https://.
        </Alert>
      )}
    </Stack>
  );
}

function DemoStationLinkListShape() {
  return <ListShape count={1} trailing />;
}
