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

export function ScreenLayouts({ resource, headingRef }) {
  const { loading, data, error, reload } = resource;
  const screens = !error && !loading && Array.isArray(data?.screens) ? data.screens : null;
  return <section className="station-layouts" aria-labelledby="station-layouts-title">
    <h3 id="station-layouts-title" ref={headingRef} tabIndex={-1}>
      Screen layouts{screens && <span aria-hidden="true">{screens.length}</span>}
    </h3>
    <div className="station-fleet-list">
      {loading ? <p role="status">Loading screen layouts…</p>
        : !screens ? <>
          <p role="alert">Screen layouts unavailable</p>
          <Button aria-label="Retry screen layouts" variant="subtle" onClick={reload}>Retry</Button>
        </> : <>
          {screens.length
            ? <ul>{screens.map(screen => <Layout key={screen.id} screen={screen} />)}</ul>
            : <p>No saved screen layouts</p>}
          <Link to={screensPath}><IconDeviceDesktopPlus aria-hidden="true" size={28} />Pair screens</Link>
        </>}
    </div>
  </section>;
}
