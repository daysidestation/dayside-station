import {
  IconBarbell, IconBooks, IconBrain, IconBrandGmail, IconBrandOpenai, IconBrandSpotifyFilled,
  IconBrandStrava, IconBrandTelegram, IconBuildingBank, IconChecklist, IconChevronRight,
  IconHeartFilled, IconMessages, IconMovie, IconPlugConnected, IconSmartHome,
} from '@tabler/icons-react';

const services = new Map([
  ['plex', [IconChevronRight, 'var(--mantine-color-yellow-7)', 5]],
  ['homeassistant', [IconSmartHome, 'var(--mantine-color-cyan-5)']],
  ['withings', [IconHeartFilled, 'var(--mantine-color-indigo-5)']],
  ['openai', [IconBrandOpenai, 'var(--ds-text-high)']],
  ['strava', [IconBrandStrava, 'var(--mantine-color-orange-7)']],
  ['gmail', [IconBrandGmail, 'var(--mantine-color-red-7)']],
  ['spotify', [IconBrandSpotifyFilled, 'var(--mantine-color-green-7)']],
  ['todoist', [IconChecklist, 'var(--mantine-color-red-8)']],
  ['telegram', [IconBrandTelegram, 'var(--mantine-color-blue-5)']],
]);

const categories = new Map([
  ['media', IconMovie], ['home_automation', IconSmartHome], ['messaging', IconMessages],
  ['ai', IconBrain], ['finance', IconBuildingBank], ['fitness', IconBarbell],
  ['books', IconBooks], ['audiobooks', IconBooks], ['ebooks', IconBooks],
]);

export function IntegrationMark({ provider, category }) {
  const [Mark = categories.get(category) ?? IconPlugConnected, color = 'var(--ds-accent)', stroke = 2] =
    services.get(provider.toLowerCase()) ?? [];
  return <Mark aria-hidden="true" size={24} color={color} stroke={stroke} />;
}
