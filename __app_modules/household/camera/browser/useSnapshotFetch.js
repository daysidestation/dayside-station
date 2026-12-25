// frontend/src/modules/CameraFeed/useSnapshotFetch.js
import { daysideApiResponse } from '../../../../frontend/src/lib/api.mjs';
import { useState, useEffect, useCallback, useRef } from 'react';

const EMPTY_SIZE = { w: 0, h: 0 };

/**
 * Fetch a camera's still picture, and another one each time `sighting` changes.
 * Until the new one is there the last one stays. Returns a blob URL and natural
 * dimensions. Each blob URL is revoked when it is replaced, on unmount or when
 * cameraId changes.
 *
 * @param {string} cameraId
 * @param {object} logger - child logger instance
 * @param {string|null} [sighting] - see sightingOf; null while the still is not needed any more
 * @returns {{ src: string|null, loading: boolean, error: boolean, naturalSize: {w:number, h:number}, onImgLoad: function }}
 */
export default function useSnapshotFetch(cameraId, logger, sighting = '') {
  const [snapshot, setSnapshot] = useState(null);
  const [size, setSize] = useState(null);
  const wanted = useRef(sighting);
  if (sighting !== null) wanted.current = sighting;
  const takeAnother = useRef(null);

  useEffect(() => {
    if (!cameraId) return;
    const controller = new AbortController();
    let url = null;
    let taken = null;
    let busy = false;
    setSnapshot(null);

    const load = async () => {
      // A camera is slow to answer, so a request under way is left to finish.
      if (busy || taken === wanted.current) return;
      busy = true;
      taken = wanted.current;
      const t0 = performance.now();
      try {
        const res = await daysideApiResponse(`/api/v1/camera/${encodeURIComponent(cameraId)}/snap?t=${Date.now()}`, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        const last = url;
        url = URL.createObjectURL(blob);
        setSnapshot({ cameraId, src: url, error: false });
        if (last) URL.revokeObjectURL(last);
        logger?.info?.('snapshot.fetched', { durationMs: Math.round(performance.now() - t0), sizeBytes: blob.size });
      } catch (err) {
        if (controller.signal.aborted) return;
        if (!url) setSnapshot({ cameraId, src: null, error: true });
        logger?.warn?.('snapshot.error', { error: err.message });
      } finally {
        busy = false;
      }
      load();
    };
    takeAnother.current = load;
    load();

    return () => {
      controller.abort();
      takeAnother.current = null;
      if (url) URL.revokeObjectURL(url);
    };
  }, [cameraId, logger]);

  useEffect(() => { takeAnother.current?.(); }, [sighting]);

  const onImgLoad = useCallback((e) => {
    const { naturalWidth, naturalHeight } = e.target;
    if (naturalWidth && naturalHeight) {
      setSize({ cameraId, naturalSize: { w: naturalWidth, h: naturalHeight } });
    }
  }, [cameraId]);

  const naturalSize = size && size.cameraId === cameraId ? size.naturalSize : EMPTY_SIZE;
  const current = snapshot?.cameraId === cameraId ? snapshot : null;
  return { src: current?.src || null, loading: Boolean(cameraId && !current), error: current?.error || false, naturalSize, onImgLoad };
}
