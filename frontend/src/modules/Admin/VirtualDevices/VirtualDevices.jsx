import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useContext } from 'react';
import { Navigate } from 'react-router-dom';
import { Stack, Text } from '@mantine/core';
import { ErrorState, LoadingState } from '../../../lib/ui/states.jsx';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { DeviceControls } from './DeviceControls.jsx';
import { useVirtualDevices } from './useVirtualDevices.js';

export default function VirtualDevices() {
  const auth = useContext(PublicAuthContext);
  // Any other household answers this address like one that does not exist.
  return auth?.data && !auth.demo ? <NoSuchPage /> : <DevicesPage />;
}
const NoSuchPage = () => <Navigate to="/admin/content/lists/menus" replace />;

function DevicesPage() {
  const control = useVirtualDevices();
  const { state, error, reload } = control;
  if (error?.status === 404) return <NoSuchPage />;
  if (!state) return error ? <ErrorState label="The devices" error={error} onRetry={reload} /> : <LoadingState componentId="DevicesPage" regionId="list"
    placeholder={DevicesPageListShape} label="the devices" />;
  return (
    <Stack gap="lg">
      <div>
        <div className="ds-page-header"><h1 className="ds-page-title">Virtual devices</h1></div>
        <Text size="sm" c="dimmed">Make any device in the house do something. To watch an app react, open the app and use the Devices button at its edge: the same controls are there.</Text>
      </div>
      {error && <Text size="sm" role="alert">{[401, 403].includes(error.status)
        ? 'You are no longer signed in as an administrator.' : 'The demo does not answer right now. Trying again.'}</Text>}
      <DeviceControls control={control} />
    </Stack>
  );
}

function DevicesPageListShape() {
  return <ListShape count={3} icon="screen" detail trailing />;
}
