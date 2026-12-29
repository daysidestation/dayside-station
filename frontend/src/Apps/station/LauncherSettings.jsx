import { useState } from 'react';
import { SegmentedControl, Switch, UnstyledButton } from '@mantine/core';
import { IconApps, IconDeviceDesktop, IconDevices, IconStar, IconStarFilled } from '@tabler/icons-react';
import { Sheet } from '../../lib/ui/Sheet.jsx';

export const launcherTabs = [
  { id: 'web', label: 'Web Apps', icon: <IconApps size={19} /> },
  { id: 'station', label: 'Station Apps', icon: <IconDeviceDesktop size={19} /> },
  { id: 'fleet', label: 'Device Fleet', icon: <IconDevices size={19} /> },
];

const defaults = { start: 'web', favorites: [], descriptions: true };

function readPreferences(key) {
  try {
    const value = key && JSON.parse(localStorage.getItem(key));
    return {
      start: value?.start === 'station' ? 'station' : 'web',
      descriptions: value?.descriptions !== false,
      favorites: Array.isArray(value?.favorites) ? value.favorites.filter(id => typeof id === 'string') : [],
    };
  } catch {
    return defaults;
  }
}

export function useLauncherPreferences(owner) {
  const key = owner && 'dayside.launcher.v1:' + owner;
  const [preferences, setPreferences] = useState(() => readPreferences(key));
  const [saved, setSaved] = useState(Boolean(key));
  function update(patch) {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }
  return { preferences, update, saved };
}

export function LauncherSettings({ open, onClose, returnFocusRef, preferences, update, saved, apps, stations }) {
  const { favorites, start, descriptions } = preferences;
  function toggle(href) {
    update({ favorites: favorites.includes(href) ? favorites.filter(id => id !== href) : [...favorites, href] });
  }

  return <Sheet returnFocusRef={returnFocusRef} open={open} onClose={onClose} title="Launcher settings">
    <div className="launcher-settings">
      <fieldset>
        <legend>Open first</legend>
        <SegmentedControl value={start} onChange={value => update({ start: value })}
          data={launcherTabs.slice(0, 2).map(({ id, label }) => ({ value: id, label }))} />
      </fieldset>
      <Switch label="Show tile descriptions" checked={descriptions}
        onChange={event => update({ descriptions: event.currentTarget.checked })} />
      {(apps.length > 0 || stations.length > 0) && <div role="group" aria-labelledby="launcher-stars" className="launcher-stars">
        <p id="launcher-stars">Star apps to show them first.</p>
        {[apps, stations].map((links, index) => links.length > 0 && <fieldset key={index}>
          <legend>{launcherTabs[index].label}</legend>
          <div className="launcher-options">
            {links.map(({ href, label }) => {
              const pinned = favorites.includes(href);
              const Star = pinned ? IconStarFilled : IconStar;
              return <UnstyledButton key={href} type="button" aria-pressed={pinned} onClick={() => toggle(href)}>
                <Star size={17} aria-hidden="true" />{label}
              </UnstyledButton>;
            })}
          </div>
        </fieldset>)}
      </div>}
      <p role="status">{saved ? 'Preferences are saved in this browser.' : 'Changes last until you leave this page.'}</p>
    </div>
  </Sheet>;
}
