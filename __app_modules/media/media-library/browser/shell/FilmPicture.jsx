// The part of a film that its screen shows. The remote has no picture of the film itself, so the cover stands in for the
// screen, and the frame on it is what fills the screen. The screen reports `config.picture` while it can do this
// (__capabilities/playback/browser/player/lib/playbackPicture.js).
import React, { useMemo, useState } from 'react';
import { Text } from '@mantine/core';
import { IconArrowsMaximize, IconCrop, IconZoomIn, IconZoomOut } from '@tabler/icons-react';
import { PICTURE_ZOOM_MAX } from '@shared-contracts/media/picture.mjs';
import { useSessionController } from '../controller/useSessionController.js';
import { SCREEN_SHAPE, WHOLE, stepView } from './pageFrame.js';
import { Control, PageStage } from './PageStage.jsx';
import { useScreenPlace } from './useScreenPlace.js';

function Picture({ deviceId, name, contentId, reported, fit, config, cover, disabled, children }) {
  const [failure, setFailure] = useState(null);
  const refused = (error) => setFailure(error && `${name} did not follow. Press again.`);
  const commands = useMemo(() => ({ view: ({ zoom, x, y }) => config.setPicture({ zoom, x, y }) }), [config]);
  const { place, move } = useScreenPlace({ deviceId, contentId, reported: { page: 1, ...reported }, commands, onFailure: refused });
  const pages = useMemo(() => (cover ? [{ index: 1, picture: cover, width: 16, height: 9 }] : []), [cover]);
  const setFit = (mode) => { setFailure(null); Promise.resolve(config.setFit(mode)).catch(refused); };
  const filled = fit === 'zoom';
  const whole = place.zoom === 1 && !filled;
  return <div className="film-picture">
    <PageStage pages={pages} shape={SCREEN_SHAPE} view={place} onView={move} disabled={disabled} missing={null} />
    <div className="film-picture__side">
      {children}
      {failure && <Text size="sm" role="status" lineClamp={2}>{failure}</Text>}
      <div className="film-picture__zoom" role="group" aria-label="Picture">
        <Control label="Zoom out" icon={IconZoomOut} disabled={disabled || place.zoom === 1} onClick={() => move(stepView(SCREEN_SHAPE, place, -1))} />
        <Control label="Zoom in" icon={IconZoomIn} disabled={disabled || place.zoom >= PICTURE_ZOOM_MAX} onClick={() => move(stepView(SCREEN_SHAPE, place, 1))} />
        {fit && <Control label="Fill the screen" icon={IconCrop} aria-pressed={filled} disabled={disabled} onClick={() => setFit(filled ? 'fit' : 'zoom')} />}
        <Control label="Whole picture" icon={IconArrowsMaximize} aria-pressed={whole} disabled={disabled} onClick={() => { move(WHOLE); if (filled) setFit('fit'); }} />
      </div>
    </div>
  </div>;
}

/** `children`: what is on, and on which screen. `otherwise`: shown instead on a screen that cannot zoom a film. */
export default function FilmPicture({ deviceId, name, cover, stale, children, otherwise }) {
  const { controller, snapshot } = useSessionController({ deviceId });
  const { picture, fit } = snapshot?.config ?? {};
  const contentId = snapshot?.currentItem?.contentId;
  if (!picture || !contentId || !controller?.config?.setPicture) return otherwise;
  return <Picture key={`${deviceId} ${contentId}`} deviceId={deviceId} name={name} contentId={contentId} reported={picture} fit={fit} config={controller.config} cover={cover} disabled={Boolean(stale)}>{children}</Picture>;
}
