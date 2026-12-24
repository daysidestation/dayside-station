import { ActionIcon, Menu } from '@mantine/core';
import { IconCheck, IconDeviceDesktop, IconMoon, IconSun } from '@tabler/icons-react';
import { ActionMenu } from './ActionMenu.jsx';
import { setColorSchemePreference, useColorSchemePreference } from '../theme/colorScheme.js';

const CHOICES = [
  { value: 'dark', label: 'Dark', icon: IconMoon },
  { value: 'light', label: 'Light', icon: IconSun },
  { value: 'auto', label: 'Match this device', icon: IconDeviceDesktop },
];

/** The dark/light switch. The choice is kept on this browser and shared by every app that offers light mode. */
export function ColorSchemeMenu() {
  const chosen = useColorSchemePreference();
  const Current = CHOICES.find(choice => choice.value === chosen).icon;
  return (
    <ActionMenu position="bottom-end" trigger={(
      <ActionIcon variant="subtle" color="gray" size="lg" className="ds-touch-target" aria-label="Appearance"><Current size={18} aria-hidden="true" /></ActionIcon>
    )}>
      {CHOICES.map(({ value, label, icon: Icon }) => (
        <Menu.Item key={value} aria-current={value === chosen || undefined} onClick={() => setColorSchemePreference(value)}
          leftSection={<Icon size={16} aria-hidden="true" />} rightSection={value === chosen ? <IconCheck size={16} aria-hidden="true" /> : null}>
          {label}
        </Menu.Item>
      ))}
    </ActionMenu>
  );
}

export default ColorSchemeMenu;
