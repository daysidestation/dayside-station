// frontend/src/modules/Media/house/HouseQuietControls.jsx
// Pause all / Stop all / Resume all (RQ-STEER-13) — on the house view
// (`HouseQuietBar`) and on the handle (`HandleHouseMenu`). Results, including
// every screen not reached, arrive through the outcome tray.
import React from 'react';
import { ActionIcon, Button, Menu } from '@mantine/core';
import { ActionMenu } from '@/lib/ui/ActionMenu.jsx';
import { IconHome, IconPlayerPauseFilled, IconPlayerPlayFilled, IconPlayerStopFilled } from '@tabler/icons-react';
import { useHouseQuiet } from "./houseQuiet.js";
import "./House.scss";

export function HouseQuietBar({ shown = 0 }) {
  const { pauseAll, stopAll, resumeAll, busy, canResume, resumable, playingCount, activeCount } = useHouseQuiet();
  // One device has its own Pause and Stop beside it, so these are for more than one, or for one that is not shown
  // (music that goes on behind a device at rest).
  const least = shown > 0 ? 2 : 1;
  const [pauses, stops] = [playingCount >= least, activeCount >= least];
  if (!pauses && !stops && !canResume) return null;
  return (
    <div className="house-toolbar" data-testid="house-quiet-bar" role="group" aria-label="Whole house">
      {pauses && (
      <Button
        data-testid="house-pause-all"
        variant="default"
        className="house-action"
        leftSection={<IconPlayerPauseFilled size={16} aria-hidden />}
        disabled={!!busy}
        loading={busy === 'pause'}
        onClick={pauseAll}
      >
        Pause all
      </Button>
      )}
      {stops && (
      <Button
        data-testid="house-stop-all"
        variant="default"
        className="house-action"
        leftSection={<IconPlayerStopFilled size={16} aria-hidden />}
        disabled={!!busy}
        loading={busy === 'stop'}
        onClick={stopAll}
      >
        Stop all
      </Button>
      )}
      {canResume && (
        <Button
          data-testid="house-resume-all"
          variant="light"
          className="house-action"
          leftSection={<IconPlayerPlayFilled size={16} aria-hidden />}
          disabled={!!busy}
          loading={busy === 'resume'}
          onClick={resumeAll}
        >
          Resume all ({resumable.length})
        </Button>
      )}
    </div>
  );
}

/** The handle's house-wide menu: one 44px button, three items. */
export function HandleHouseMenu() {
  const { pauseAll, stopAll, resumeAll, busy, canResume, resumable, playingCount, activeCount } = useHouseQuiet();
  return (
    <ActionMenu
      position="top-end"
      withinPortal
      dropdownProps={{ 'data-testid': 'mini-house-menu-panel' }}
      trigger={
        <ActionIcon
          size={44}
          variant="subtle"
          aria-label="Whole house: pause, stop or resume every screen"
          data-testid="mini-house-menu"
          loading={!!busy}
        >
          <IconHome size={18} aria-hidden />
        </ActionIcon>
      }
    >
      <Menu.Label>Whole house</Menu.Label>
      <Menu.Item data-testid="mini-pause-all" leftSection={<IconPlayerPauseFilled size={16} aria-hidden />} disabled={playingCount === 0} onClick={pauseAll}>
        Pause all
      </Menu.Item>
      <Menu.Item data-testid="mini-stop-all" leftSection={<IconPlayerStopFilled size={16} aria-hidden />} disabled={activeCount === 0} onClick={stopAll}>
        Stop all
      </Menu.Item>
      {canResume && (
        <Menu.Item data-testid="mini-resume-all" leftSection={<IconPlayerPlayFilled size={16} aria-hidden />} onClick={resumeAll}>
          Resume all ({resumable.length})
        </Menu.Item>
      )}
    </ActionMenu>
  );
}
