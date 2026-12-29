/**
 * When the progress store refuses a write (its namespace could not be read,
 * or the write could not commit), the report fails. Nothing that tells another
 * system "this was recorded" may run after it (SD05.2).
 */
import { describe, it, expect, vi } from 'vitest';
import { RecordPlaybackProgress } from "./RecordPlaybackProgress.mjs";
import { MediaProgress } from "../../../../content-catalog/server/domain/entities/MediaProgress.mjs";

describe('RecordPlaybackProgress when the store refuses the write', () => {
  it('rejects and tells no other system the progress was recorded', async () => {
    const refusal = new Error('Progress namespace plex/shows was not changed: it is not a mapping of items');
    const memory = { findProgress: vi.fn(async () => null), saveProgress: vi.fn(async () => { throw refusal; }) };
    const ledger = { observe: vi.fn(async () => {}), end: vi.fn(async () => {}) };
    const session = { execute: vi.fn(async () => {}) };
    const sync = { onProgressUpdate: vi.fn() };
    const eventBus = { publish: vi.fn(), emit: vi.fn() };
    const useCase = new RecordPlaybackProgress({
      contentCatalog: {
        resolveSource: () => ({ source: 'plex' }),
        progressNamespace: async () => 'plex/shows',
        getItem: async () => ({ title: 'Episode', type: 'episode', duration: 600, metadata: {} }),
      },
      mediaProgressMemory: memory,
      playLedger: ledger,
      reportPlaybackSession: session,
      progressSyncService: sync,
      progressSyncSources: new Set(['plex']),
      eventBus,
      createMediaProgress: (props) => new MediaProgress(props),
      nowTimestamp: () => '2026-01-02 03:00:00',
      nowEpoch: () => 0,
      nowIso: () => '2026-01-02T03:00:00.000Z',
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    });

    await expect(useCase.execute({
      type: 'plex', assetId: 'plex:1', seconds: 85, percent: 14, deviceId: 'tv', spotDeviceId: 'fleet:tv',
    })).rejects.toBe(refusal);

    expect(memory.saveProgress).toHaveBeenCalledTimes(1);
    expect(sync.onProgressUpdate).not.toHaveBeenCalled();
    expect(session.execute).not.toHaveBeenCalled();
    expect(ledger.observe).not.toHaveBeenCalled();
    expect(eventBus.publish).not.toHaveBeenCalled();
    expect(eventBus.emit).not.toHaveBeenCalled();
  });
});
