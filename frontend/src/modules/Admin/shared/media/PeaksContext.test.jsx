// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('../../../../lib/api.mjs', () => ({ DaysideAPI: async () => ({}) }));
const contentFilterPeaks = vi.hoisted(() => vi.fn(() => []));
vi.mock('../../ContentFilter/reviewPeaks.js', async (orig) => ({ ...(await orig()), usePeaks: contentFilterPeaks }));
const { RangeEditor } = await import('./RangeEditor.jsx');
const { PeaksContext } = await import('./PeaksContext.jsx');


describe('PeaksContext', () => {
  it('feeds the editor from the provider, called with the strip window, not from the content filter', () => {
    const stub = vi.fn(() => [{ start: 10, rate: 200, peaks: Uint8Array.from({ length: 2000 }, () => 200) }]);
    const { container } = render(<PeaksContext.Provider value={stub}><RangeEditor span={[10, 20]} /></PeaksContext.Provider>);
    expect(stub).toHaveBeenCalled();
    const [from, to] = stub.mock.calls[0];
    expect(from).toBeLessThanOrEqual(10);
    expect(to).toBeGreaterThanOrEqual(20);
    expect(container.querySelector('[data-wave="on"]')).not.toBeNull();
    expect(contentFilterPeaks).not.toHaveBeenCalled();
  });
});
