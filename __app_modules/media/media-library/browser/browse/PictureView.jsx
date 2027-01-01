import { Skeleton } from '#frontend/lib/ui/Skeleton.jsx';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
// One picture, large, over the whole page. It is looked at, not played: no player, no bar and no words of playing.
import React, { useEffect, useState } from 'react';
import { IconX } from '@tabler/icons-react';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { DaysideMediaPath } from '../../../../../frontend/src/lib/api.mjs';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import { LoadErrorLine } from '../shared/LoadErrorLine.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import { NotFoundView } from '../shell/NotFoundView.jsx';
import { pictureUrl } from '../lib/pictureUrl.js';
import { infoUrl } from './browsePath.js';
import './PictureView.scss';

/** @param {{ contentId: string, label?: string|null, thumbnail?: string|null }} props  the last two: what the press already knew */
export function PictureView({ contentId, label = null, thumbnail = null }) {
  const { pop, nameEntry } = useNav();
  const { data, error, reload } = useApiResource(infoUrl(contentId));
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);
  const title = data?.title ?? label;
  useEffect(() => { nameEntry?.(title); }, [nameEntry, title]);
  useHotkey('escape', () => pop());
  const full = pictureUrl(data);
  const failed = broken || error || (data && !full);
  const readTimer = useLoadingRegion('PictureView', 'picture', failed ? 'failed' : ready ? 'loaded' : thumbnail ? 'cancelled' : 'loading');
  if (error?.status === 404) return <NotFoundView />;
  return (
    <section className="picture-view" aria-label="Picture" data-testid="picture-view">
      {/* The small copy is there at once; the whole picture takes its place when it has loaded. */}
      {!thumbnail && !ready && !failed && <DataSlot timing={readTimer} outcome="loading" name="picture" placeholder={PictureViewShape} />}
      {thumbnail && !ready && <img className="picture-view__picture" src={DaysideMediaPath(thumbnail)} alt={title ?? ''} />}
      {full && !broken && (
        <img className="picture-view__picture" data-testid="picture-view-full" data-ready={ready || undefined} src={DaysideMediaPath(full)}
          alt={ready || !thumbnail ? title ?? '' : ''} onLoad={() => setReady(true)} onError={() => setBroken(true)} />
      )}
      {failed && <div className="picture-view__error"><LoadErrorLine kind="picture" error={error} testId="picture-error" onRetry={() => { setBroken(false); reload(); }} /></div>}
      <PlainButton className="picture-view__close" data-testid="picture-close" aria-label="Close" autoFocus onClick={() => pop()}>
        <IconX size={24} aria-hidden />
      </PlainButton>
    </section>
  );
}

export default PictureView;

function PictureViewShape() {
  return <Skeleton className="picture-view__picture" height="100%" radius="0" />;
}
