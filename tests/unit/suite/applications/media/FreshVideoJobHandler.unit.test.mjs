/**
 * FreshVideoJobHandler Unit Tests
 *
 * Tests the scheduler-compatible handler for fresh video downloads.
 *
 * These tests verify that createFreshVideoJobHandler validates mediaPath
 * early (fail-fast) with a proper ValidationError before instantiating
 * FreshVideoService.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFreshVideoJobHandler } from "../../../../../__app_modules/media/media-library/server/application/FreshVideoJobHandler.mjs";
import { FilesystemFreshVideoMediaStore } from "../../../../../__app_modules/media/media-library/server/adapters/persistence/FilesystemFreshVideoMediaStore.mjs";

describe('FreshVideoJobHandler', () => {
  describe('createFreshVideoJobHandler', () => {
    let tempDir;

    beforeAll(() => {
      // Create temp directory for valid path tests
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'freshvideo-test-'));
    });

    afterAll(() => {
      // Cleanup temp directory
      if (tempDir && fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it('should throw ValidationError if mediaStore is undefined', () => {
      const mockGateway = { download: vi.fn() };
      const sourceCatalog = { list: vi.fn().mockResolvedValue([]) };
      const mockLogger = { info: vi.fn(), error: vi.fn() };

      expect(() => createFreshVideoJobHandler({
        videoSourceGateway: mockGateway,
        sourceCatalog,
        mediaStore: undefined,
        logger: mockLogger
      })).toThrow(/mediaStore.*required/i);
    });

    it('should throw ValidationError if mediaStore is null', () => {
      const mockGateway = { download: vi.fn() };
      const sourceCatalog = { list: vi.fn().mockResolvedValue([]) };
      const mockLogger = { info: vi.fn(), error: vi.fn() };

      expect(() => createFreshVideoJobHandler({
        videoSourceGateway: mockGateway,
        sourceCatalog,
        mediaStore: null,
        logger: mockLogger
      })).toThrow(/mediaStore.*required/i);
    });

    it('should throw ValidationError if mediaStore is absent', () => {
      const mockGateway = { download: vi.fn() };
      const sourceCatalog = { list: vi.fn().mockResolvedValue([]) };
      const mockLogger = { info: vi.fn(), error: vi.fn() };

      expect(() => createFreshVideoJobHandler({
        videoSourceGateway: mockGateway,
        sourceCatalog,
        mediaStore: null,
        logger: mockLogger
      })).toThrow(/mediaStore.*required/i);
    });

    it('should create handler successfully with a media store', () => {
      const mockGateway = { download: vi.fn() };
      const sourceCatalog = { list: vi.fn().mockResolvedValue([]) };
      const mockLogger = { info: vi.fn(), error: vi.fn() };

      const handler = createFreshVideoJobHandler({
        videoSourceGateway: mockGateway,
        sourceCatalog,
        mediaStore: new FilesystemFreshVideoMediaStore({ mediaRoot: tempDir }),
        lockOwnerId: 4242,
        logger: mockLogger
      });

      expect(typeof handler).toBe('function');
    });
  });

  it('fails the run when no source could be fetched, and not when one could', async () => {
    const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'freshvideo-run-'));
    const run = (kinds) => {
      const outcomes = [...kinds];
      return createFreshVideoJobHandler({
        videoSourceGateway: { downloadLatest: async () => ({ kind: outcomes.shift(), error: 'offline' }), fetchChannelMetadata: async () => null },
        sourceCatalog: { list: async () => kinds.map((_, i) => ({ provider: 'source' + i, src: 'web', id: String(i) })) },
        mediaStore: new FilesystemFreshVideoMediaStore({ mediaRoot }),
        lockOwnerId: 4242,
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      })();
    };
    await expect(run(['failed', 'failed'])).rejects.toThrow('from 2 source(s)');
    await expect(run(['failed', 'downloaded'])).resolves.toMatchObject({ skipped: false });
    fs.rmSync(mediaRoot, { recursive: true, force: true });
  });
});
