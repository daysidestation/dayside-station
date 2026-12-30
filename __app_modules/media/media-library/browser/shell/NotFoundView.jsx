// shell/NotFoundView.jsx
// An address that leads nowhere: the page says so, shows what was asked for, and offers somewhere to look.
import React, { useContext, useLayoutEffect } from 'react';
import { Group } from '@mantine/core';
import { Button } from '@/lib/ui/Button.jsx';
import { StateMessage } from '@/lib/ui/states.jsx';
import { toUrl } from '../lib/routes.js';
import { SearchLauncherContext } from './SearchLauncherContext.js';
import { useNav } from './NavProvider.jsx';

export function NotFoundView() {
  const { view, params, goToArea, arrival, showMissing } = useNav();
  useLayoutEffect(() => {
    showMissing?.(true);
    return () => showMissing?.(false);
  }, [arrival, showMissing]);
  const search = useContext(SearchLauncherContext);
  return (
    <StateMessage state="empty" titleAs="h1" className="not-found" data-testid="not-found" title="That isn’t in the Library"
      detail={toUrl({ view, params }) ?? undefined}>
      <Group gap="xs">
        <Button density="compact" onClick={() => goToArea('catalog')}>Catalog</Button>
        {search?.openSearchIn && <Button density="compact" variant="secondary" onClick={() => search.openSearchIn()}>Search</Button>}
      </Group>
    </StateMessage>
  );
}

export default NotFoundView;
