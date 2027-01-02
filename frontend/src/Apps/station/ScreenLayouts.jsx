import { DataSlot } from '../../lib/ui/DataSlot.jsx';
import { SkeletonText } from '../../lib/ui/Skeleton.jsx';
import { useLoadingRegion } from '../../lib/ui/useLoadingRegion.js';
import { denied, stationRead } from './stationRead.js';
import { Button } from '@mantine/core';
import { IconDeviceDesktop, IconDeviceDesktopPlus, IconRectangle, IconRectangleVertical } from '@tabler/icons-react';
import { Link } from 'react-router-dom';

export const screensPath = '/admin/household/screens';

function Layout({ screen: { name, resolution } }) {
  const { width, height } = resolution ?? {};
  const measured = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;
  const Icon = !measured || width === height ? IconDeviceDesktop
    : width > height ? IconRectangle : IconRectangleVertical;
  return <li>
    <Icon aria-hidden="true" size={28} />
    <strong>{name}</strong>
    {measured && <span>{width} × {height}</span>}
  </li>;
}

function LayoutRowsShape() {
  return <ul aria-hidden="true">
    {[0, 1, 2].map(i => <li key={i}><SkeletonText width="75%" /><SkeletonText width="6ch" /></li>)}
  </ul>;
}

export function ScreenLayouts({ resource, headingRef }) {
  const screens = Array.isArray(resource.data?.screens) ? resource.data.screens : null;
  const state = stationRead(resource, screens);
  const timing = useLoadingRegion('ScreenLayouts', 'layouts', state.outcome);
  // The server may already be visible below this panel. Keep only its geometry.
  if (denied(resource.error)) return <div className="station-layouts" inert="" aria-hidden="true">
    <h3 />
    <div className="station-fleet-list" />
  </div>;
  return <section className="station-layouts" aria-labelledby="station-layouts-title">
    <h3 id="station-layouts-title" ref={headingRef} tabIndex={-1}>
      Screen layouts{screens && <span aria-hidden="true">{screens.length}</span>}
    </h3>
    <div className="station-fleet-list">
      <DataSlot className="station-layout-rows" componentId="ScreenLayouts" regionId="layouts"
        {...state} timing={timing} name="screen layouts" placeholder={LayoutRowsShape}
        refused={<><span>Screen layouts unavailable</span>
          <Button aria-label="Retry screen layouts" variant="subtle" onClick={resource.reload}>Retry</Button></>}
        empty={<p>No saved screen layouts</p>}>
        <ul>{screens?.map(screen => <Layout key={screen.id} screen={screen} />)}</ul>
      </DataSlot>
      {screens && <Link to={screensPath}><IconDeviceDesktopPlus aria-hidden="true" size={28} />Pair screens</Link>}
    </div>
  </section>;
}
