import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { useOnApproverLock } from './useOnApproverLock.js';

describe('useOnApproverLock', () => {
  it('answers each new lock once, and not the starting value', () => {
    const onLock = vi.fn();
    const { rerender } = renderHook(({ seq }) => useOnApproverLock(seq, onLock), { initialProps: { seq: 0 } });
    expect(onLock).not.toHaveBeenCalled();
    rerender({ seq: 1 });
    expect(onLock).toHaveBeenCalledTimes(1);
    rerender({ seq: 1 });
    expect(onLock).toHaveBeenCalledTimes(1);
    rerender({ seq: 2 });
    expect(onLock).toHaveBeenCalledTimes(2);
  });
});
