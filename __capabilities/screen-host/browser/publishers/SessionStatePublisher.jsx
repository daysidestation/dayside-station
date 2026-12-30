import React, { useMemo } from 'react';
import { useSessionStatePublisher } from './useSessionStatePublisher.js';
import { createSessionSource } from "../../../playback/browser/sessions.mjs";
import { useSessionSourceContext } from "../../../playback/browser/sessions.mjs";
import {
  getPlaybackFit, subscribePlaybackFit, getPlaybackPicture, subscribePlaybackPicture, getPlaybackFullscreen, subscribePlaybackFullscreen,
} from "../../../playback/browser/playback-fit.mjs";
import { withRowMedia } from '@shared-contracts/media/itemMedia.mjs';

/**
 * The snapshot with how the picture meets this screen (config.fit), the part of the
 * film it shows while it draws one (config.picture) and, when the
 * screen's app offers one, its fullscreen (config.fullscreen), so a remote shows
 * them as the screen has them.
 */
export function withDisplay(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || !snapshot.config) return snapshot;
  const fullscreen = getPlaybackFullscreen(), picture = getPlaybackPicture();
  return {
    ...snapshot,
    config: { ...snapshot.config, fit: getPlaybackFit(), ...(picture && { picture }), ...(fullscreen === null ? {} : { fullscreen }) },
  };
}

/**
 * SessionStatePublisher — renderless component that mounts the
 * session-state publisher for a screen.
 *
 * Sibling to <CommandAckPublisher>. Either may be mounted independently.
 * Mount this one whenever the screen has `wsConfig.publishState === true`.
 *
 * Source resolution: explicit `source` prop wins, else context-provided
 * source, else a fallback idle source keyed on deviceId so the published
 * snapshot at least carries the owner identity while no player is mounted.
 */
export function SessionStatePublisher({ deviceId, source: explicitSource }) {
  const ctxSource = useSessionSourceContext();

  const fallbackSource = useMemo(() => {
    if (!deviceId) return null;
    return createSessionSource({ ownerId: deviceId });
  }, [deviceId]);

  const source = explicitSource ?? ctxSource ?? fallbackSource;

  const getSnapshot = useMemo(
    () => (source ? () => withRowMedia(withDisplay(source.getSnapshot())) : null),
    [source],
  );
  // A change of fit, picture or fullscreen publishes too, as a player change does.
  const subscribe = useMemo(
    () => (source ? (listener) => {
      const offs = [source.subscribe(listener), subscribePlaybackFit(() => listener?.onChange?.()), subscribePlaybackFullscreen(() => listener?.onChange?.()), subscribePlaybackPicture(() => listener?.onChange?.())];
      return () => offs.forEach((off) => { if (typeof off === 'function') off(); });
    } : null),
    [source],
  );

  useSessionStatePublisher({ deviceId, getSnapshot, subscribe });

  return null;
}

export default SessionStatePublisher;
