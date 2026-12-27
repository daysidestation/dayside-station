import { createElement } from 'react';
import {
  IconBox, IconDeviceGamepad2, IconHeartbeat, IconHome, IconMovie, IconNotebook,
  IconPlugConnected, IconSchool, IconServer, IconTools, IconWallet,
} from '@tabler/icons-react';

// Presentation only. The contracts supply every group, its label and its contents.
// The app domains use the same symbols as the station's public site.
const domains = new Map([
  ['core', { weight: 0, Icon: IconServer }],
  ['services', { weight: 10, Icon: IconPlugConnected }],
  ['household', { weight: 20, Icon: IconHome }],
  ['media', { weight: 30, Icon: IconMovie }],
  ['learning', { weight: 40, Icon: IconSchool }],
  ['wellness', { weight: 50, Icon: IconHeartbeat }],
  ['personal', { weight: 60, Icon: IconNotebook }],
  ['money', { weight: 70, Icon: IconWallet }],
  ['games', { weight: 80, Icon: IconDeviceGamepad2 }],
  ['tools', { weight: 110, Icon: IconTools }],
]);
const other = { weight: 100, Icon: IconBox };
const domain = id => domains.get(id) ?? other;

export function catalogGroups(groups) {
  return [...(groups ?? [])].sort((a, b) => domain(a.id).weight - domain(b.id).weight
    || (a.label ?? a.id).localeCompare(b.label ?? b.id) || a.id.localeCompare(b.id));
}

export function DomainIcon({ id }) {
  return createElement(domain(id).Icon, { className: 'access-domain-icon', size: 18, stroke: 1.7, 'aria-hidden': true });
}
