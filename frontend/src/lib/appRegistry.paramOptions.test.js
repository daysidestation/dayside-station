import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DaysideAPI } from './api.mjs';
import { resolveParamOptions } from './appRegistry.js';

vi.mock('./api.mjs', () => ({
  DaysideAPI: vi.fn(),
  DaysideMediaPath: path => path,
}));

describe('resolveParamOptions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('passes request cancellation to the household options read', async () => {
    DaysideAPI.mockResolvedValue({ users: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', group_label: 'Bob' },
    ] });
    const controller = new AbortController();

    await expect(resolveParamOptions({ options: 'household' }, { signal: controller.signal })).resolves.toEqual([
      { value: 'alice', label: 'Alice', thumbnail: '/static/img/users/alice' },
      { value: 'bob', label: 'Bob', thumbnail: '/static/img/users/bob' },
    ]);
    expect(DaysideAPI).toHaveBeenCalledWith('/api/v1/gratitude/bootstrap', {}, 'GET', { signal: controller.signal });
  });
});
