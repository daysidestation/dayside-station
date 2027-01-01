import { GridShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import React from 'react';
import { Stack } from '@mantine/core';
import { useHubStatus } from "./hooks/useHubStatus.js";
import { useHubConfig } from "./hooks/useHubConfig.js";
import { useHubMutations } from "./hooks/useHubMutations.js";
import { useStaleness } from "./hooks/useStaleness.js";
import { useStatusOverlay } from "../../../../../../frontend/src/hooks/useStatusOverlay.js";
import { EmptyState, ErrorState, LoadingState, StateMessage } from "#frontend/lib/ui/states.jsx";
import DeviceCard from "./components/DeviceCard.jsx";
import { StalenessBanner } from "./components/StalenessBanner.jsx";
import "./PlaybackHubPage.scss";

/**
 * PlaybackHubPage — single-page admin entry for the playback-hub bounded
 * context. Renders one DeviceCard per device in the config.
 *
 * Composes:
 *   useHubStatus()    → { devices, fetchedAt }
 *   useStatusOverlay()→ { statusView, predict, pending } (optimistic overlay)
 *   useHubConfig()    → { config, loading, error, revalidate }
 *   useHubMutations() → { sendCommand, updateDevice, saveFire, deleteFire }
 *
 * The `statusView` from useStatusOverlay wraps the raw WS status with
 * optimistic predictions so a click flips the UI immediately while the
 * affected control greys out until the WS broadcaster confirms.
 */
export default function PlaybackHubPage() {
  const { devices: realStatus, fetchedAt: statusFetchedAt } = useHubStatus();
  const { statusView, predict, pending } = useStatusOverlay(realStatus);
  const { config, loading, error, notConfigured, revalidate } = useHubConfig();
  const mutations = useHubMutations({ revalidate });
  const { isStale, secondsSinceUpdate } = useStaleness(statusFetchedAt);

  if (loading && !config) {
    return <LoadingState componentId="PlaybackHubPage" regionId="grid" placeholder={PlaybackHubPageGridShape} label="the playback hub" />;
  }
  if (error && !config) {
    return (
      <ErrorState title="Couldn't load the playback hub settings" error={{ message: String(error) }} onRetry={revalidate} />
    );
  }
  if (notConfigured) {
    return <StateMessage title="No playback hub is connected to this station"
      detail="A playback hub is a small computer that plays music to the household's Bluetooth speakers and headphones, each on its own. Once one is connected, this page shows what every speaker is playing, its volume and its daily start times." />;
  }
  if (!config?.devices?.length) {
    return (
      <EmptyState title="No speakers are set up on the playback hub yet" />
    );
  }

  const allFires = config.scheduled || [];

  return (
    <Stack gap="md" p="md" className="playback-hub-page">
      <StalenessBanner isStale={isStale} secondsSinceUpdate={secondsSinceUpdate} />
      {config.devices.map((device) => (
        <DeviceCard
          key={device.color}
          slot={device}
          status={statusView.get(device.color)}
          scheduledFires={allFires.filter((f) => f.target === device.color)}
          mutations={mutations}
          predict={predict}
          pending={pending}
        />
      ))}
    </Stack>
  );
}

function PlaybackHubPageGridShape() {
  return <GridShape count={4} ratio="16 / 9" className="playback-hub-page" />;
}
