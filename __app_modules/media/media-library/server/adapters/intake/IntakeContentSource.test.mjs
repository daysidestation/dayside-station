import { describe, it, expect, vi } from 'vitest';
import { IntakeContentSource } from './IntakeContentSource.mjs';
import { EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { PlayableItem } from '../../../../../../__capabilities/content-catalog/server/items.mjs';

const quietLogger = { debug: vi.fn(), info() {}, warn() {}, error() {} };

const S24 = Object.freeze({
  sourceId: 'kc-s24',
  sourceName: "KC's S24",
  transport: 'paused',
  track: { title: 'Endurance', artist: 'Alfred Lansing', album: 'Endurance', durationMs: 37267805 },
  positionMs: 1945716,
  sampledAt: 1796791496287,
});
const UNTITLED = Object.freeze({
  sourceId: 'tablet', sourceName: 'Tablet', transport: 'playing',
  track: { title: null, artist: null, album: null, durationMs: null },
  positionMs: 0, sampledAt: 1,
});

function build(sessions = [S24, UNTITLED]) {
  const getIntakeSession = {
    execute: vi.fn((id) => {
      const found = sessions.find((s) => s.sourceId === id);
      if (!found) throw new EntityNotFoundError('IntakeSession', id);
      return found;
    }),
  };
  const listIntakeSessions = { execute: vi.fn(() => sessions) };
  const source = new IntakeContentSource({ getIntakeSession, listIntakeSessions, logger: quietLogger });
  return { source, getIntakeSession, listIntakeSessions };
}

describe('IntakeContentSource', () => {
  it('declares its identity and capabilities', () => {
    const { source } = build();
    expect(source.source).toBe('intake');
    expect(source.prefixes).toEqual([{ prefix: 'intake' }]);
    expect(source.getCapabilities()).toEqual(['playable']);
  });

  it('builds a remote-timeline audio PlayableItem from the session', async () => {
    const { source, getIntakeSession } = build();
    const item = await source.getItem('intake:kc-s24');
    expect(getIntakeSession.execute).toHaveBeenCalledWith('kc-s24');
    expect(item).toBeInstanceOf(PlayableItem);
    expect(item).toMatchObject({
      id: 'intake:kc-s24',
      source: 'intake',
      localId: 'kc-s24',
      title: 'Endurance',
      subtitle: 'Alfred Lansing',
      type: 'intake',
      mediaType: 'audio',
      mediaUrl: '/api/v1/intake/kc-s24/stream',
      duration: 37267.805,
      resumable: false,
      thumbnail: null,
    });
    expect(item.metadata).toEqual({
      contentFormat: 'audio',
      timeline: 'remote',
      transport: 'remote',
      intakeId: 'kc-s24',
      artist: 'Alfred Lansing',
      album: 'Endurance',
      sourceName: "KC's S24",
      positionMs: 1945716,
      durationMs: 37267805,
      playbackState: 'paused',
    });
  });

  it('accepts a bare id', async () => {
    const { source } = build();
    expect((await source.getItem('kc-s24')).id).toBe('intake:kc-s24');
  });

  it('titles an untitled session with the phone name and leaves duration null', async () => {
    const { source } = build();
    const item = await source.getItem('intake:tablet');
    expect(item.title).toBe('Tablet');
    expect(item.subtitle).toBeNull();
    expect(item.duration).toBeNull();
    expect(item.metadata.durationMs).toBeNull();
  });

  it('answers null when there is no session, logging at debug', async () => {
    const { source } = build();
    expect(await source.getItem('intake:ghost')).toBeNull();
    expect(quietLogger.debug).toHaveBeenCalledWith('intake.content.no-session', { sourceId: 'ghost' });
  });

  it('answers null for a bad id without asking the use case', async () => {
    const { source, getIntakeSession } = build();
    expect(await source.getItem('intake:../etc')).toBeNull();
    expect(await source.getItem('intake:')).toBeNull();
    expect(await source.getItem('INTAKE:KC S24')).toBeNull();
    expect(getIntakeSession.execute).not.toHaveBeenCalled();
  });

  it('rethrows errors other than not-found', async () => {
    const source = new IntakeContentSource({
      getIntakeSession: { execute: () => { throw new Error('boom'); } },
      listIntakeSessions: { execute: () => [] },
      logger: quietLogger,
    });
    await expect(source.getItem('intake:kc-s24')).rejects.toThrow('boom');
  });

  it('resolvePlayables answers the one item, or none', async () => {
    const { source } = build();
    expect((await source.resolvePlayables('intake:kc-s24')).map((i) => i.id)).toEqual(['intake:kc-s24']);
    expect(await source.resolvePlayables('intake:ghost')).toEqual([]);
  });

  it('getList of the bare prefix lists every session', async () => {
    const { source } = build();
    expect((await source.getList('intake:')).map((i) => i.id)).toEqual(['intake:kc-s24', 'intake:tablet']);
    expect((await source.getList('')).map((i) => i.id)).toEqual(['intake:kc-s24', 'intake:tablet']);
  });

  it('getList of one source is empty (a session is not a container)', async () => {
    const { source, listIntakeSessions } = build();
    expect(await source.getList('intake:kc-s24')).toEqual([]);
    expect(listIntakeSessions.execute).not.toHaveBeenCalled();
  });

  it('honours a custom stream path prefix', async () => {
    const source = new IntakeContentSource({
      getIntakeSession: { execute: () => S24 },
      listIntakeSessions: { execute: () => [] },
      streamPathPrefix: '/media/intake/',
      logger: quietLogger,
    });
    expect((await source.getItem('intake:kc-s24')).mediaUrl).toBe('/media/intake/kc-s24/stream');
  });

  it('requires both use cases', () => {
    expect(() => new IntakeContentSource({ listIntakeSessions: { execute() {} } })).toThrow();
    expect(() => new IntakeContentSource({ getIntakeSession: { execute() {} } })).toThrow();
  });
});
