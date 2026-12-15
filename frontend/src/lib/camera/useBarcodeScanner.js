/**
 * useBarcodeScanner — the rear camera, read for a retail barcode.
 *
 * Shared by Health (food UPCs) and School (book ISBNs). It owns the camera
 * and nothing else: the native `BarcodeDetector` where the browser has one, a
 * lazily loaded `@zxing/browser` reader where it does not, and the stream's
 * whole lifecycle. It reports ONE decode per start and then releases the
 * camera, so a caller never debounces a barcode held in front of the lens.
 * What a decoded value means — a UPC, an ISBN, nothing — is the caller's
 * business; to scan again after rejecting one, change `restartKey`.
 *
 * A code counts only when `confirmReads` frames in a row agree on it (empty
 * frames between them are fine). A phone camera can read one blurred frame as
 * a different code that still passes its check digit; the next frame almost
 * never repeats that mistake, so the agreement costs a few milliseconds.
 *
 * `continuous` keeps the camera running after a decode and reports each new
 * code as it arrives: a code still in view (seen again within
 * `repeatAfterMs`) is not reported twice. That is the scan-after-scan mode.
 *
 * Which lens: a phone with several back lenses may hand `facingMode:
 * 'environment'` a lens that cannot focus at arm's length (a telephoto's
 * nearest focus is 40 cm or more), and the code stays blurred however long it
 * is held. So the scanner picks the lens itself: the one that last read a code
 * on this device, else the main lens (the lowest-numbered back camera, which
 * Android lists first). It asks for continuous autofocus and a 1080p stream,
 * and offers `nextLens()`, `focusAt(x, y)` and the torch. `struggling` turns
 * true when the camera has been live a while without reading anything, for a
 * caller to offer that help. `camera.opened` logs the lens and its settings.
 *
 * `cameraState`: `idle` (inactive) | `starting` | `live` | `done` (a decode
 * landed, or the caller called `stop()`; the camera is released) | `denied`.
 * Denied covers a refused permission AND a browser with no camera API: both
 * mean "type the number instead".
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const RETAIL_BARCODE_FORMATS = Object.freeze(['upc_a', 'upc_e', 'ean_13', 'ean_8']);

/** The native detector's format names, as zxing's `BarcodeFormat` keys. */
const ZXING_FORMAT = Object.freeze({
  upc_a: 'UPC_A', upc_e: 'UPC_E', ean_13: 'EAN_13', ean_8: 'EAN_8',
  // The household's own printed codes (go:, cmd:, nut:, sch: cards, worksheet QRs).
  qr_code: 'QR_CODE', code_128: 'CODE_128', code_39: 'CODE_39', data_matrix: 'DATA_MATRIX',
});

const LENS_KEY = 'dayside.barcode.lens';
const STRUGGLING_MS = 7000;
const VIDEO = Object.freeze({ width: { ideal: 1920 }, height: { ideal: 1080 } });

/**
 * The back lenses among `enumerateDevices()` results, main lens first.
 * Android labels them "camera2 0, facing back"; the number orders them, and 0
 * is the main lens. A device whose label says front is left out; unlabelled
 * ones are kept (a browser that hides labels has said nothing either way).
 */
export function backLenses(devices) {
  const index = (label) => {
    const m = /camera2?\s*(\d+)/i.exec(label || '');
    return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
  };
  return (devices || [])
    .filter((d) => d.kind === 'videoinput' && !/front|user|selfie/i.test(d.label || ''))
    .map((d, order) => ({ deviceId: d.deviceId, label: d.label || '', order }))
    .sort((a, b) => index(a.label) - index(b.label) || a.order - b.order)
    .map(({ deviceId, label }) => ({ deviceId, label }));
}

/** The lens to open: the one picked, else the one that last read a code, else the main lens. */
export function chooseLens(lenses, { picked = null, remembered = null } = {}) {
  const has = (id) => id && lenses.some((l) => l.deviceId === id);
  if (has(picked)) return picked;
  if (has(remembered)) return remembered;
  return lenses[0]?.deviceId ?? null;
}

function rememberedLens() {
  try { return window.localStorage?.getItem(LENS_KEY) || null; } catch { return null; }
}

function rememberLens(deviceId) {
  try { if (deviceId) window.localStorage?.setItem(LENS_KEY, deviceId); } catch { /* private mode */ }
}

/**
 * @param {object} args
 * @param {boolean} args.active - camera on while true
 * @param {{current: HTMLVideoElement|null}} args.videoRef - the element the caller renders
 * @param {(value: string) => void} args.onDecode - called once per start
 * @param {string[]} [args.formats]
 * @param {unknown} [args.restartKey] - change it to start a fresh scan
 * @param {number} [args.confirmReads] - agreeing reads needed before a decode counts (default 2)
 * @param {boolean} [args.continuous] - keep reading after a decode
 * @param {number} [args.repeatAfterMs] - continuous: a code must leave the view this long to count again
 * @param {{info?: Function, warn?: Function}|null} [args.logger]
 */
export function useBarcodeScanner({
  active, videoRef, onDecode, formats = RETAIL_BARCODE_FORMATS, restartKey = 0, logger = null, confirmReads = 2,
  continuous = false, repeatAfterMs = 2500,
}) {
  const [cameraState, setCameraState] = useState('idle');
  const [lenses, setLenses] = useState([]);
  const [lens, setLens] = useState(null);
  const [picked, setPicked] = useState(null);
  const [struggling, setStruggling] = useState(false);
  const [torch, setTorch] = useState({ available: false, on: false });
  const trackRef = useRef(null);
  const focusTimer = useRef(null);
  const callback = useRef(onDecode);
  callback.current = onDecode;
  const stopRef = useRef(() => {});

  useEffect(() => {
    if (!active) {
      setCameraState('idle');
      return undefined;
    }
    let stream = null;
    let stopped = false;
    let fired = false;
    let zxingControls = null;
    let struggleTimer = null;
    const stop = () => {
      stopped = true;
      clearTimeout(struggleTimer);
      clearTimeout(focusTimer.current);
      trackRef.current = null;
      zxingControls?.stop?.();
      stream?.getTracks?.().forEach((track) => track.stop());
      // A released stream left on the element keeps its last frame (and, on
      // some browsers, the camera light) until the element goes away.
      if (videoRef.current) videoRef.current.srcObject = null;
    };
    // The caller's stop (and a decode) also says so in `cameraState`; the
    // effect's own cleanup does not, because the next run sets the state.
    const finish = () => {
      if (!stopped) setCameraState('done');
      stop();
    };
    stopRef.current = finish;
    let candidate = null;
    let agreeing = 0;
    let rejected = 0;
    let reported = null;
    let reportedSeenAt = 0;
    const emit = (value, via) => {
      if (stopped || fired) return;
      if (continuous && value === reported && Date.now() - reportedSeenAt < repeatAfterMs) {
        reportedSeenAt = Date.now();
        return;
      }
      if (value !== candidate) {
        if (candidate !== null) rejected += 1;
        candidate = value;
        agreeing = 0;
      }
      agreeing += 1;
      if (agreeing < Math.max(1, confirmReads)) return;
      // This lens read a code: it is the one to open next time.
      rememberLens(trackRef.current?.getSettings?.().deviceId);
      clearTimeout(struggleTimer);
      setStruggling(false);
      if (continuous) {
        logger?.info?.(`decode.${via}`, { reads: agreeing, rejected, continuous: true });
        reported = value;
        reportedSeenAt = Date.now();
        candidate = null;
        agreeing = 0;
        rejected = 0;
        callback.current?.(value);
        return;
      }
      fired = true;
      logger?.info?.(`decode.${via}`, { reads: agreeing, rejected });
      finish();
      callback.current?.(value);
    };

    setCameraState('starting');
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera API in this browser');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', ...VIDEO } });
        if (stopped) { stream.getTracks().forEach((track) => track.stop()); return; }
        // Labels are readable only once the camera is allowed: choose the lens now, and reopen on it
        // when the browser's pick was another.
        let found = [];
        try { found = backLenses(await navigator.mediaDevices.enumerateDevices?.()); } catch { found = []; }
        if (stopped) { stream.getTracks().forEach((track) => track.stop()); return; }
        const want = chooseLens(found, { picked, remembered: rememberedLens() });
        const opened = stream.getVideoTracks?.()[0]?.getSettings?.().deviceId;
        if (want && opened && want !== opened) {
          stream.getTracks().forEach((track) => track.stop());
          stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: want }, ...VIDEO } });
          if (stopped) { stream.getTracks().forEach((track) => track.stop()); return; }
        }
        const track = stream.getVideoTracks?.()[0] || null;
        trackRef.current = track;
        const caps = track?.getCapabilities?.() || {};
        if (caps.focusMode?.includes?.('continuous')) {
          await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        }
        const settings = track?.getSettings?.() || {};
        setLenses(found);
        setLens(settings.deviceId || want || null);
        setTorch({ available: Boolean(caps.torch), on: false });
        logger?.info?.('camera.opened', {
          lens: settings.deviceId ? found.findIndex((l) => l.deviceId === settings.deviceId) + 1 : null,
          lenses: found.length, label: track?.label || null, width: settings.width, height: settings.height,
          focusMode: settings.focusMode || null, focusModes: caps.focusMode || null, picked: Boolean(picked),
        });
        const video = videoRef.current;
        if (!video) throw new Error('no video element to show the camera in');
        video.srcObject = stream;
        await video.play();
        if (stopped) return;
        setCameraState('live');
        setStruggling(false);
        struggleTimer = setTimeout(() => { if (!stopped) setStruggling(true); }, STRUGGLING_MS);

        if ('BarcodeDetector' in window) {
          const detector = new window.BarcodeDetector({ formats: [...formats] });
          const tick = async () => {
            if (stopped) return;
            try {
              const codes = await detector.detect(video);
              if (stopped) return; // closed while detect() was in flight
              if (codes.length) emit(codes[0].rawValue, 'native');
            } catch { /* frame not ready */ }
            if (!stopped) requestAnimationFrame(tick);
          };
          tick();
        } else {
          const { BrowserMultiFormatReader, BarcodeFormat } = await import('@zxing/browser');
          if (stopped) return;
          const reader = new BrowserMultiFormatReader();
          // The same formats the native path asks for, so a QR code or a
          // shelf label is never read as a number.
          const possible = formats.map((name) => BarcodeFormat?.[ZXING_FORMAT[name]]).filter((value) => value !== undefined);
          if (possible.length) reader.possibleFormats = possible;
          zxingControls = await reader.decodeFromVideoElement(video, (result) => {
            if (result) emit(result.getText(), 'zxing');
          });
          // A decode that fired before the controls existed could not stop them.
          if (stopped) zxingControls?.stop?.();
        }
      } catch (error) {
        logger?.warn?.('camera.unavailable', { error: error?.message });
        if (!stopped) {
          stop();
          setCameraState('denied');
        }
      }
    })();

    return stop;
    // `formats`, `logger` and `videoRef` are fixed per caller; restarting the
    // camera because a caller re-created an array would flash the preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, restartKey, picked]);

  const stop = useCallback(() => stopRef.current(), []);

  /** Opens the next back lens (or the previous, `step` -1); the camera restarts on it. */
  const nextLens = useCallback((step = 1) => {
    if (lenses.length < 2) return;
    const at = Math.max(0, lenses.findIndex((l) => l.deviceId === lens));
    const next = lenses[(at + step + lenses.length) % lenses.length].deviceId;
    logger?.info?.('camera.lens-changed', { from: at + 1, to: lenses.findIndex((l) => l.deviceId === next) + 1, of: lenses.length });
    setPicked(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lenses, lens]);

  /**
   * Focuses on a point of the preview (0..1 from the left and top), then goes
   * back to continuous focus. Where the browser cannot take a point, asking
   * for focus again still makes the lens search.
   */
  const focusAt = useCallback((x, y) => {
    const track = trackRef.current;
    if (!track?.applyConstraints) return;
    const caps = track.getCapabilities?.() || {};
    const modes = caps.focusMode || [];
    const once = modes.includes('single-shot') ? 'single-shot' : modes.includes('continuous') ? 'continuous' : null;
    const point = { pointsOfInterest: [{ x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }] };
    track.applyConstraints({ advanced: [{ ...(once ? { focusMode: once } : {}), ...point }] })
      .catch(() => (once ? track.applyConstraints({ advanced: [{ focusMode: once }] }) : null))
      .catch(() => {});
    clearTimeout(focusTimer.current);
    if (modes.includes('continuous')) {
      focusTimer.current = setTimeout(() => {
        trackRef.current?.applyConstraints?.({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      }, 1500);
    }
  }, []);

  const toggleTorch = useCallback(() => {
    const track = trackRef.current;
    if (!track?.applyConstraints) return;
    const on = !torch.on;
    track.applyConstraints({ advanced: [{ torch: on }] })
      .then(() => setTorch((t) => ({ ...t, on })))
      .catch(() => setTorch({ available: false, on: false }));
  }, [torch.on]);

  return {
    cameraState, stop, struggling, focusAt, toggleTorch, torch,
    lenses, lensIndex: Math.max(0, lenses.findIndex((l) => l.deviceId === lens)), nextLens,
  };
}

export default useBarcodeScanner;
