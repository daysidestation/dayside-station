import { describe, it, expect, vi } from 'vitest';
import { StartCatalogMediaLesson } from '../../../../__app_modules/learning/school/server/application/usecases/StartCatalogMediaLesson.mjs';

describe('starting an assigned catalog lesson', () => {
  const address = { learnerId: 'kid', subjectId: 'math', lessonId: 'count' };
  const make = () => {
    const catalog = { lesson: vi.fn(async () => ({ lesson: { lifecycleUnitId: 'count-unit' } })) };
    const selection = { kind: 'move', entry: { unitId: 'count-unit' }, move: { kind: 'play' }, sessionId: 'session' };
    const next = { peek: vi.fn(async () => selection), execute: vi.fn(async () => selection) };
    const dispatch = { execute: vi.fn(async () => ({ status: 'dispatched' })) };
    const completion = { execute: vi.fn(async () => ({ status: 'already_completed', released: true })) };
    return { catalog, next, dispatch, completion, start: new StartCatalogMediaLesson({ catalog, next, dispatch, completion }) };
  };
  it('checks the assigned catalog and agenda before opening and dispatching the session', async () => {
    const x = make();
    expect((await x.start.execute(address)).status).toBe('dispatched');
    expect(x.catalog.lesson).toHaveBeenCalledTimes(2);
    expect(x.next.peek).toHaveBeenCalledWith({ learnerId: 'kid', subject: 'math' });
    expect(x.dispatch.execute).toHaveBeenCalledWith({ sessionId: 'session' });
  });
  it('recovers a saved media completion through the assigned agenda action', async () => {
    const x = make();
    const pending = { kind: 'move', entry: { unitId: 'count-unit' }, move: { kind: 'settle' }, sessionId: 'session' };
    x.next.peek.mockResolvedValue(pending); x.next.execute.mockResolvedValue(pending);
    expect((await x.start.execute(address)).status).toBe('already_completed');
    expect(x.completion.execute).toHaveBeenCalledWith({ sessionId: 'session' });
    expect(x.dispatch.execute).not.toHaveBeenCalled();
    x.start.dispatch = null;
    expect((await x.start.execute(address)).status).toBe('already_completed');
  });
  it('never starts another agenda entry or content withdrawn after opening', async () => {
    const x = make();
    x.next.peek.mockResolvedValueOnce({ kind: 'move', entry: { unitId: 'other' }, move: { kind: 'play' } });
    expect((await x.start.execute(address)).status).toBe('unavailable');
    expect(x.next.execute).not.toHaveBeenCalled();
    x.catalog.lesson.mockResolvedValueOnce({ lesson: { lifecycleUnitId: 'count-unit' } }).mockResolvedValueOnce(null);
    expect((await x.start.execute(address)).status).toBe('unavailable');
    expect(x.dispatch.execute).not.toHaveBeenCalled();
  });
});
