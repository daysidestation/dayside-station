import { useState, useEffect, useRef, useMemo } from 'react';
import { getChildLogger } from '../../../../frontend/src/lib/logging/singleton.js';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';

const ON_OPEN_DEBOUNCE_MS = 5 * 60 * 1000; // 5 minutes
const CONFIG_RETRY_DELAYS = [2000, 5000, 10000]; // retry after 2s, 5s, 10s
let lastOnOpenTime = 0;

/**
 * Loads piano config (one request: app settings and this page's device block) and manages HA script lifecycle.
 * Retries config fetch on failure to prevent gamesConfig staying null.
 *
 * `deviceConfig` is this screen's `piano-visualizer` block: the
 * keyboard's range and the HA `on_open`/`on_close` scripts. It arrives with the
 * piano settings, because a shared screen may not read the whole device list.
 *
 * @returns {{ gamesConfig: Object|null, deviceConfig: Object|null }}
 */
export function usePianoConfig() {
  const logger = useMemo(() => getChildLogger({ component: 'piano-config' }), []);
  const [gamesConfig, setGamesConfig] = useState(null);
  // Whole parsed piano app config. Hero needs `sheetmusic` for its song picker
  // and previously read it from the kiosk's ActivePianoProvider, which does not
  // exist on the office screen.
  const [appConfig, setAppConfig] = useState(null);
  const [deviceConfig, setDeviceConfig] = useState(null);
  // The household zone, served beside the file. Learn reads the study day on it.
  const [timezone, setTimezone] = useState(null);
  const pianoConfigRef = useRef(null);
  const [configRefused, setConfigRefused] = useState(false);
  const [configFailed, setConfigFailed] = useState(false);
  const [request, setRequest] = useState(0);
  const retryConfig = () => setRequest(value => value + 1);

  useEffect(() => {
    let cancelled = false;
    setConfigFailed(false);
    setConfigRefused(false);

    const fetchGamesConfig = async (attempt = 0) => {
      try {
        const pianoAppConfig = await DaysideAPI('api/v1/piano/display-config');
        const gamesC = pianoAppConfig?.parsed?.games ?? null;
        if (!cancelled) {
          setConfigFailed(!pianoAppConfig?.parsed);
          setGamesConfig(gamesC); setAppConfig(pianoAppConfig?.parsed ?? null);
          setTimezone(typeof pianoAppConfig?.householdTimezone === 'string' ? pianoAppConfig.householdTimezone : null);
        }
        return pianoAppConfig?.visualizer ?? {};
      } catch (err) {
        if (cancelled) return null;
        if (err.status === 401 || err.status === 403) {
          setConfigRefused(true);
          setConfigFailed(true);
          return null;
        }
        if (attempt < CONFIG_RETRY_DELAYS.length && !cancelled) {
          logger.warn('games-config-retry', { attempt: attempt + 1, error: err.message });
          await new Promise(r => setTimeout(r, CONFIG_RETRY_DELAYS[attempt]));
          return cancelled ? null : fetchGamesConfig(attempt + 1);
        }
        logger.warn('games-config-failed', { error: err.message, attempts: attempt + 1 });
        return null;
      }
    };

    const initPiano = async () => {
      try {
        const pianoConfig = await fetchGamesConfig();
        if (cancelled) return;
        if (!pianoConfig) { setConfigFailed(true); return; }
        pianoConfigRef.current = pianoConfig;
        setDeviceConfig(pianoConfig);

        if (pianoConfig?.on_open) {
          const now = Date.now();
          if (now - lastOnOpenTime < ON_OPEN_DEBOUNCE_MS) {
            logger.debug('ha.on-open-debounced', {
              scriptId: pianoConfig.on_open,
              lastCalledSecsAgo: Math.round((now - lastOnOpenTime) / 1000),
            });
          } else {
            lastOnOpenTime = now;
            DaysideAPI(`/api/v1/home/ha/script/${pianoConfig.on_open}`, {}, 'POST')
              .then(() => logger.debug('ha.on-open-executed', { scriptId: pianoConfig.on_open }))
              .catch(err => logger.warn('ha.on-open-failed', { error: err.message }));
          }
        }
      } catch (err) {
        logger.warn('config-load-failed', { error: err.message });
      }
    };
    initPiano();

    return () => { cancelled = true; };
  }, [logger, request]);

  // Retrying a settings fetch does not close the piano.
  useEffect(() => {
    return () => {
      const config = pianoConfigRef.current;
      pianoConfigRef.current = null;
      if (config?.on_close) {
        DaysideAPI(`/api/v1/home/ha/script/${config.on_close}`, {}, 'POST')
          .catch(err => logger.warn('ha.on-close-failed', { error: err.message }));
      }
    };
  }, [logger]);

  return { gamesConfig, deviceConfig, appConfig, timezone, configFailed, configRefused, retryConfig };
}
