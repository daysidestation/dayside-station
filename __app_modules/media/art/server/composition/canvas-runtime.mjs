import { createCanvasRouter } from '../api/canvas.mjs';
import { CanvasService } from '../application/canvas/services/CanvasService.mjs';
import { CanvasSelectionService } from '../domain/CanvasSelectionService.mjs';
import { GetCanvasImage } from '../application/canvas/usecases/GetCanvasImage.mjs';
import { FilesystemCanvasImageRepository } from '../adapters/FilesystemCanvasImageRepository.mjs';

export function createCanvasImageUseCase(canvasBasePath) {
  return canvasBasePath
      ? new GetCanvasImage({ repository: new FilesystemCanvasImageRepository({ rootDir: canvasBasePath }) })
      : null;
}

export function createCanvasRuntime({ registry, canvasBasePath, clock, server, logger = console }) {
  const rotations = new Map();
  const lastShown = new Map();
  const scheduler = {
    cancelRotation(key) {
      rotations.get(key)?.cancel();
      rotations.delete(key);
    },
    scheduleRotation(key, interval, advance) {
      scheduler.cancelRotation(key);
      let busy = false;
      const cancel = clock.every(interval, async () => {
        if (busy) return;
        busy = true;
        try { await advance(); }
        catch (error) { logger.warn?.('canvas.rotation.failed', { message: error.message }); }
        finally { busy = false; }
      });
      rotations.set(key, { cancel, interval, advance });
    },
    resetTimer(key) {
      const active = rotations.get(key);
      if (active) scheduler.scheduleRotation(key, active.interval, active.advance);
    },
  };
  server?.once('close', () => {
    for (const key of rotations.keys()) scheduler.cancelRotation(key);
    lastShown.clear();
  });

  const canvasService = new CanvasService({
    contentSources: [registry.get('canvas-filesystem'), registry.get('canvas-immich')].filter(Boolean),
    selectionService: new CanvasSelectionService(),
    scheduler,
    contextProvider: {
      getTimeSlot: () => null,
      getContext: () => ({ filters: {}, options: { mode: 'sequential' } }),
    },
    // Sequential selection needs only the last picture for each display.
    historyStore: {
      getShownHistory: key => lastShown.has(key) ? [lastShown.get(key)] : [],
      recordShown: (key, id) => lastShown.set(key, id),
    },
  });
  return createCanvasRouter({ canvasService, getCanvasImage: createCanvasImageUseCase(canvasBasePath) });
}
