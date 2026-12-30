import { MediaPlaybackProvider } from "./MediaPlaybackProvider.jsx";
// frontend/src/Apps/LibraryApp.jsx
// The household's universal content front door + universal remote.
// Design source-of-truth: __docs/reference/media/media-app.md
import React, { useEffect } from 'react';
import '@mantine/core/styles.css';
import { AppThemeProvider } from '@/lib/ui';
import { configure as configureLogger } from "../../../../frontend/src/lib/logging/Logger.js";
import useDocumentTitle from "../../../../frontend/src/hooks/useDocumentTitle.js";
import { MEDIA_PACK } from "./theme/mediaTheme.js";
import { MediaAppShell } from "./shell/MediaAppShell.jsx";
import { SearchProvider } from "./search/SearchProvider.jsx";
import mediaLog from "./logging/mediaLog.js";
import { wsService } from "../../../../frontend/src/services/WebSocketService.js";
import { RouteActivity } from "../../../../__capabilities/screen-host/browser/publishers.mjs";
import { useClientIdentity } from "./identity/useClientIdentity.js";
import { LocalSessionContext } from "./session/LocalSessionContext.js";
import "./LibraryApp.scss";
import { SignInProvider } from './shared/ReadSlot.jsx';

function MediaActivity() {
  const { clientId } = useClientIdentity();
  const { controller } = React.useContext(LocalSessionContext);
  return <RouteActivity appId="media" deviceId={`browser:${clientId}`} local={controller} />;
}

export default function LibraryApp() {
  useDocumentTitle('Library');

  useEffect(() => {
    // `sessionLog` on the root logger is what makes mediaLog's events DURABLE
    // (the backend session-file transport gates on context.app +
    // context.sessionLog — see mediaLog.js). Same pattern as the other
    // DS-migrated apps (LifeApp, FitnessApp, PianoApp).
    configureLogger({ context: { app: 'media', sessionLog: true } });
    // Device shape belongs on the FIRST event of the session. A 2026-08-16
    // report of "couldn't search on mobile, in portrait" had to be sized from a
    // viewport that only appeared incidentally inside an audio-shader warning —
    // nothing else in the stream said how big the screen was, or which way up.
    const s = typeof window !== 'undefined' ? window.screen : null;
    mediaLog.mounted({
      viewport: typeof window !== 'undefined'
        ? { width: window.innerWidth, height: window.innerHeight }
        : null,
      orientation: s?.orientation?.type
        ?? (typeof window !== 'undefined'
          ? (window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait')
          : null),
      devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : null,
    });
    // C9.4/C9.7: a backend outage must never reload this page out from
    // under local playback. Kiosk routes keep the default behavior.
    const releaseAutoReload = wsService.suppressAutoReload('media local playback');
    return () => {
      releaseAutoReload();
      mediaLog.unmounted({});
      configureLogger({ context: { sessionLog: false } });
    };
  }, []);

  return (
    <AppThemeProvider pack={MEDIA_PACK} forceColorScheme="dark">
      <MediaPlaybackProvider activity={<MediaActivity />}>
        <SignInProvider>
        <SearchProvider>
          <div className="media-app">
            <MediaAppShell />
          </div>
        </SearchProvider>
        </SignInProvider>
      </MediaPlaybackProvider>
    </AppThemeProvider>
  );
}
