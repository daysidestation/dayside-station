import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DaysideAPI } from '../../lib/api.mjs';
import { createAppLogger } from '../../lib/ui/createAppLogger.js';
import { useBarcodeScanner } from '../../lib/camera/useBarcodeScanner.js';
import { wsService } from '../../services/WebSocketService.js';
import './PhoneScanPage.scss';

const logger = createAppLogger('scan').child('phone-scan');

/** Every kind of code the house prints or buys: its own QR and label codes, and retail barcodes. */
export const PHONE_SCAN_FORMATS = Object.freeze([
  'qr_code', 'code_128', 'code_39', 'data_matrix', 'ean_13', 'ean_8', 'upc_a', 'upc_e',
]);
export const ROUTE_STORAGE_KEY = 'dayside.scan.route';
export const OUTCOME_WAIT_MS = 3000;
const MAX_SCANS = 10;
const ROUTE_LABEL = { content: 'Content', nutribot: 'Kitchen' };
const DONE_LABEL = {
  content: 'Sent to the screen', command: 'Command sent', school: 'School scan recorded', economy: 'Certificate redeemed',
  nutrition: 'Fridge sheet applied', product: 'Food logged', book: 'Book scanned', worksheet: 'Worksheet recorded',
};
const BLANK_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const newScanId = () => (typeof crypto?.randomUUID === 'function'
  ? crypto.randomUUID()
  : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

function savedRoute(routes) {
  try {
    const saved = window.localStorage.getItem(ROUTE_STORAGE_KEY);
    return routes.includes(saved) ? saved : routes[0];
  } catch {
    return routes[0];
  }
}

/** What one scan's row says. */
export function scanLine(scan) {
  if (scan.state === 'sending' || scan.state === 'waiting') return 'Sending…';
  if (scan.state === 'failed') return scan.message || 'Not sent. Scan it again.';
  if (scan.state === 'sent') return 'Sent';
  if (scan.ok === false) return scan.message || 'Nothing happened';
  return scan.message || DONE_LABEL[scan.namespace] || 'Done';
}

/**
 * The phone's camera as a household barcode reader.
 *
 * Every decode is posted to /api/v1/scan/phone, which hands it to the same
 * ingress as the physical readers, so a `go:` card plays, a `cmd:` code runs, a
 * fridge sheet applies and a grocery UPC logs food exactly as at the kitchen gun.
 * The camera keeps running; each scan gets a row with what it did (the backend
 * broadcasts the outcome on `barcode-relay`), or "Sent" if no answer arrives
 * within three seconds.
 */
export default function PhoneScanPage() {
  const navigate = useNavigate();
  const videoRef = useRef(null);
  const live = useRef(true);
  const waiting = useRef(new Map());
  const [scanner, setScanner] = useState(null);
  const [setupError, setSetupError] = useState(null);
  const [route, setRoute] = useState(null);
  const [scans, setScans] = useState([]);
  const [paused, setPaused] = useState(false);
  const routeRef = useRef(null);
  routeRef.current = route;

  const update = useCallback((scanId, patch) => {
    if (!live.current) return;
    setScans((list) => list.map((scan) => (scan.scanId === scanId ? { ...scan, ...patch } : scan)));
  }, []);

  useEffect(() => {
    live.current = true;
    DaysideAPI('api/v1/scan/phone').then((answer) => {
      if (!live.current) return;
      const routes = Array.isArray(answer?.routes) && answer.routes.length ? answer.routes : ['content'];
      setScanner({ device: answer?.device, routes });
      setRoute(savedRoute(routes));
    }).catch((error) => {
      if (!live.current) return;
      logger.warn('setup.failed', { status: error?.status, code: error?.body?.code });
      setSetupError(error?.body?.code === 'NO_SCANNER_FOR_USER'
        ? 'No phone scanner is set up for you yet.'
        : 'The scanner could not reach home. Try again in a moment.');
    });

    // The outcome can arrive before the POST's answer, so a scan waits here
    // from the moment it is sent.
    const unsubscribe = wsService.subscribeTopic('barcode-relay', (frame) => {
      if (frame?.type !== 'scan-outcome') return;
      const entry = waiting.current.get(frame.eventId);
      if (!entry) return;
      clearTimeout(entry.timer);
      waiting.current.delete(frame.eventId);
      update(frame.eventId, { state: 'done', ok: frame.ok !== false, namespace: frame.namespace, message: frame.message || '' });
    });

    const pause = () => setPaused(true);
    const onVisibility = () => setPaused(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', pause);
    const timers = waiting.current;
    return () => {
      live.current = false;
      unsubscribe?.();
      timers.forEach((entry) => clearTimeout(entry.timer));
      timers.clear();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', pause);
    };
  }, [update]);

  async function send(code) {
    const scanId = newScanId();
    const scanRoute = routeRef.current;
    setScans((list) => [{ scanId, code, state: 'sending' }, ...list].slice(0, MAX_SCANS));
    navigator.vibrate?.(30);
    const body = { code, scanId, route: scanRoute };
    const entry = { timer: null };
    waiting.current.set(scanId, entry);
    // The same scanId on a retry: the backend acts on it once.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await DaysideAPI('api/v1/scan/phone', body, 'POST');
        logger.info('scan.sent', { route: scanRoute });
        if (!live.current || waiting.current.get(scanId) !== entry) return; // answered already
        update(scanId, { state: 'waiting' });
        entry.timer = setTimeout(() => {
          waiting.current.delete(scanId);
          update(scanId, { state: 'sent' });
        }, OUTCOME_WAIT_MS);
        return;
      } catch (error) {
        if (error?.transient && attempt === 0) continue;
        waiting.current.delete(scanId);
        logger.warn('scan.failed', { status: error?.status, code: error?.body?.code });
        update(scanId, { state: 'failed', message: error?.body?.error });
        return;
      }
    }
  }

  const { cameraState } = useBarcodeScanner({
    active: Boolean(scanner) && !paused,
    continuous: true,
    videoRef,
    logger,
    formats: PHONE_SCAN_FORMATS,
    onDecode: (code) => { if (live.current) void send(code); },
  });

  const chooseRoute = (next) => {
    setRoute(next);
    try { window.localStorage.setItem(ROUTE_STORAGE_KEY, next); } catch { /* private mode: the choice lasts this visit */ }
  };

  const done = () => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate('/home');
  };

  const denied = cameraState === 'denied';
  return (
    <div className="phone-scan">
      <div className="phone-scan__stage">
        <video ref={videoRef} muted playsInline autoPlay poster={BLANK_POSTER}
          className={`phone-scan__video${cameraState === 'live' ? ' is-live' : ''}`} />
        {scanner && !denied && <div className="phone-scan__guide" aria-hidden="true" />}
      </div>

      <header className="phone-scan__bar">
        <h1 className="phone-scan__title">Scan</h1>
        {scanner?.routes.length > 1 && (
          <div className="phone-scan__routes" role="radiogroup" aria-label="Send scans to">
            {scanner.routes.map((option) => (
              <button key={option} type="button" role="radio" aria-checked={route === option}
                className={`phone-scan__route${route === option ? ' is-selected' : ''}`}
                onClick={() => chooseRoute(option)}>
                {ROUTE_LABEL[option] || option}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="phone-scan__done" onClick={done}>Done</button>
      </header>

      <section className="phone-scan__list" aria-live="polite">
        {setupError && <p className="phone-scan__hint">{setupError}</p>}
        {!setupError && !scans.length && (
          <p className="phone-scan__hint">
            {denied ? 'The camera is off. Allow it for this page in Settings.' : 'Point at a code. Each one is sent as it is read.'}
          </p>
        )}
        <ul>
          {scans.map((scan) => (
            <li key={scan.scanId} className={`phone-scan__row is-${scan.state}${scan.ok === false ? ' is-refused' : ''}`}>
              <span className="phone-scan__code">{scan.code}</span>
              <span className="phone-scan__outcome">{scanLine(scan)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
