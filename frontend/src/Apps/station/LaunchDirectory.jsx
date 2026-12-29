import { Link } from 'react-router-dom';
import { Title } from '@mantine/core';
import { IconDeviceDesktop, IconStarFilled } from '@tabler/icons-react';

function LaunchGroup({ links, title, descriptions, starred = false }) {
  if (!links.length) return null;

  return <div className="station-launch-group">
    {title && <Title order={3}>{title}</Title>}
    {starred && <span hidden id="station-starred-description">Starred</span>}
    <div className="station-launch-list">
      {links.map(({ id, label, href, description, icon }) => {
        const Icon = icon || IconDeviceDesktop;
        const describe = descriptions && description;
        const details = [starred && 'station-starred-description', describe && `task-${id}`].filter(Boolean).join(' ');
        return <Link key={id} to={href} state={id === 'screen' ? { stationTrial: true } : undefined}
          className="station-launch" aria-label={label} aria-describedby={details || undefined}>
          {typeof icon === 'string' ? <img src={icon} alt="" width="24" height="24" />
            : <Icon size={24} stroke={1.7} aria-hidden="true" />}
          <span>
            <strong>{label}{starred && <IconStarFilled size={15} aria-hidden="true" />}</strong>
            {describe && <span id={`task-${id}`}>{description}</span>}
          </span>
        </Link>;
      })}
    </div>
  </div>;
}

export function LaunchDirectory({ links, preferences: { favorites, descriptions } }) {
  const rank = new Map(favorites.map((href, index) => [href, index]));
  const starred = links.filter(link => rank.has(link.href)).sort((a, b) => rank.get(a.href) - rank.get(b.href));
  const remaining = links.filter(link => !rank.has(link.href));

  return <div className="station-launch-groups">
    <LaunchGroup links={starred} title="Starred" descriptions={descriptions} starred />
    <LaunchGroup links={remaining} title={starred.length ? 'All apps' : null} descriptions={descriptions} />
  </div>;
}
